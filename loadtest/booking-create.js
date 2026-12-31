import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const EVENT_ID = __ENV.EVENT_ID || 'cmxwe81vo00020yqhgmmivv03';
const SEAT_IDS = (__ENV.SEAT_IDS || '')
  .split(',')
  .map((seatId) => seatId.trim())
  .filter(Boolean);
const ACCESS_TOKEN = __ENV.ACCESS_TOKEN || '';
const EMAIL = __ENV.LOADTEST_EMAIL || '';
const PASSWORD = __ENV.LOADTEST_PASSWORD || '';
const VUS = Number(__ENV.VUS || '15');

const bookingCreateDuration = new Trend('booking_create_duration_ms', true);
const bookingCreateSuccess = new Rate('booking_create_success');
const bookingCreateConflict = new Rate('booking_create_conflict');
const bookingCreateErrors = new Counter('booking_create_errors');

export const options = {
  stages: [
    { duration: '10s', target: 5 },
    { duration: '2m', target: VUS },
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<1000'],
    booking_create_duration_ms: ['p(95)<1000'],
    booking_create_errors: ['count<10'],
  },
};

http.setResponseCallback(
  http.expectedStatuses(
    { min: 200, max: 299 },
    409,
  ),
);

function login() {
  if (!EMAIL || !PASSWORD) {
    throw new Error(
      'Set ACCESS_TOKEN or set both LOADTEST_EMAIL and LOADTEST_PASSWORD.',
    );
  }

  const response = http.post(
    `${BASE_URL}/auth/login`,
    JSON.stringify({ email: EMAIL, password: PASSWORD }),
    {
      headers: { 'Content-Type': 'application/json' },
      tags: { name: 'POST /auth/login' },
    },
  );

  if (response.status !== 201 && response.status !== 200) {
    throw new Error(`Login failed with status ${response.status}: ${response.body}`);
  }

  const token = response.json('accessToken');
  if (!token) {
    throw new Error('Login response did not contain accessToken.');
  }
  return token;
}

export function setup() {
  if (!EVENT_ID) {
    throw new Error('Set EVENT_ID to a published event ID.');
  }

  let availableSeatIds = SEAT_IDS;
  if (availableSeatIds.length === 0) {
    const mapResponse = http.get(
      `${BASE_URL}/events/${encodeURIComponent(EVENT_ID)}/seats/map`,
      { tags: { name: 'GET /events/:eventId/seats/map' } },
    );
    if (mapResponse.status !== 200) {
      throw new Error(`Failed to load seat map: ${mapResponse.status}: ${mapResponse.body}`);
    }

    try {
      const sections = mapResponse.json();
      availableSeatIds = sections.flatMap((section) =>
        section.rows.flatMap((row) =>
          row.seats
            .filter((seat) => seat.status === 'AVAILABLE')
            .map((seat) => seat.id),
        ),
      );
    } catch (error) {
      throw new Error(`Failed to parse seat map: ${error}`);
    }
  }

  if (availableSeatIds.length === 0) {
    throw new Error('No available seats were found for this event.');
  }

  return {
    accessToken: ACCESS_TOKEN || login(),
    seatIds: availableSeatIds,
  };
}

export default function (data) {
  const globalIndex = (Number(__VU) - 1) + Number(__ITER) * VUS;
  const seatIndex = globalIndex % data.seatIds.length;
  const seatId = data.seatIds[seatIndex];
  const idempotencyKey = `loadtest-${__VU}-${__ITER}-${Date.now()}`;

  const response = http.post(
    `${BASE_URL}/events/${encodeURIComponent(EVENT_ID)}/bookings`,
    JSON.stringify({ seatIds: [seatId] }),
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${data.accessToken}`,
        'Idempotency-Key': idempotencyKey,
      },
      tags: { name: 'POST /events/:eventId/bookings' },
    },
  );

  check(response, {
    'booking creation has an expected outcome': (result) =>
      (result.status >= 200 && result.status < 300) ||
      result.status === 409,
  });
  const isSuccess = response.status >= 200 && response.status < 300;
  const isConflict = response.status === 409;
  const isFailure = !isSuccess && !isConflict;
  bookingCreateDuration.add(response.timings.duration);
  bookingCreateSuccess.add(isSuccess);
  bookingCreateConflict.add(isConflict);
  if (isFailure) {
    bookingCreateErrors.add(1);
  }

  sleep(1);
}
