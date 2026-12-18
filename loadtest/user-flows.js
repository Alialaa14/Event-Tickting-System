import http from 'k6/http';
import { check, sleep } from 'k6';

const baseUrl = (__ENV.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const eventId = __ENV.EVENT_ID;
const accessToken = __ENV.ACCESS_TOKEN;
const virtualUsers = Number(__ENV.VUS || 25);
const duration = __ENV.DURATION || '5m';
const checkoutEnabled = __ENV.ENABLE_CHECKOUT === 'true';
const runId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
let bookingAttempted = false;
let bookingId;
const authHeaders = { Authorization: `Bearer ${accessToken}` };

export const options = {
  scenarios: {
    user_flows: {
      executor: 'constant-vus',
      vus: virtualUsers,
      duration,
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.05'],
    http_req_duration: ['p(95)<1500'],
  },
};

function jsonResponse(response) {
  try {
    return JSON.parse(response.body);
  } catch {
    return null;
  }
}

export function setup() {
  if (!eventId || !accessToken) {
    throw new Error('EVENT_ID and ACCESS_TOKEN are required');
  }
  if (!Number.isInteger(virtualUsers) || virtualUsers < 1) {
    throw new Error('VUS must be a positive integer');
  }
  if (checkoutEnabled && __ENV.PAYMOB_MODE !== 'mock') {
    throw new Error(
      'For checkout load tests, set PAYMOB_MODE=mock in both the API and k6 environment',
    );
  }

  const encodedEventId = encodeURIComponent(eventId);
  const eventResponse = http.get(`${baseUrl}/events/${encodedEventId}`);
  if (
    !check(eventResponse, {
      'event is public': (response) => response.status === 200,
    })
  ) {
    throw new Error(`Could not load event ${eventId}`);
  }

  const seatMapResponse = http.get(
    `${baseUrl}/events/${encodedEventId}/seats/map`,
  );
  if (
    !check(seatMapResponse, {
      'seat map is available': (response) => response.status === 200,
    })
  ) {
    throw new Error(`Could not load seat map for event ${eventId}`);
  }

  const seatMap = jsonResponse(seatMapResponse);
  const availableSeatIds = (Array.isArray(seatMap) ? seatMap : [])
    .flatMap((section) => section.rows || [])
    .flatMap((row) => row.seats || [])
    .filter((seat) => seat.status === 'AVAILABLE')
    .map((seat) => seat.id);

  if (availableSeatIds.length < virtualUsers) {
    throw new Error(
      `Need at least ${virtualUsers} available seats; found ${availableSeatIds.length}`,
    );
  }

  return {
    eventId,
    seatIds: availableSeatIds.slice(0, virtualUsers),
  };
}

export default function (data) {
  const encodedEventId = encodeURIComponent(data.eventId);

  check(http.get(`${baseUrl}/events?page=1&limit=10`), {
    'event listing responds successfully': (response) =>
      response.status === 200,
  });
  check(http.get(`${baseUrl}/events/${encodedEventId}`), {
    'event details respond successfully': (response) => response.status === 200,
  });
  check(http.get(`${baseUrl}/events/${encodedEventId}/seats/availability`), {
    'seat availability responds successfully': (response) =>
      response.status === 200,
  });
  check(http.get(`${baseUrl}/events/${encodedEventId}/seats/map`), {
    'seat map responds successfully': (response) => response.status === 200,
  });
  check(http.get(`${baseUrl}/bookings/me`, { headers: authHeaders }), {
    'my bookings respond successfully': (response) => response.status === 200,
  });
  if (bookingId) {
    check(
      http.get(`${baseUrl}/bookings/${encodeURIComponent(bookingId)}`, {
        headers: authHeaders,
      }),
      {
        'booking details respond successfully': (response) =>
          response.status === 200,
      },
    );
  }

  if (!bookingAttempted) {
    bookingAttempted = true;
    const bookingResponse = http.post(
      `${baseUrl}/events/${encodedEventId}/bookings`,
      JSON.stringify({ seatIds: [data.seatIds[__VU - 1]] }),
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `loadtest-${runId}-${__VU}`,
        },
      },
    );
    const bookingCreated = check(bookingResponse, {
      'booking is reserved': (response) => response.status === 201,
    });

    if (bookingCreated) {
      const booking = jsonResponse(bookingResponse);
      bookingId = booking?.data?.bookingId;
      check(bookingId, {
        'booking response contains bookingId': (value) => Boolean(value),
      });

      if (bookingId && checkoutEnabled) {
        const checkoutResponse = http.post(
          `${baseUrl}/bookings/${encodeURIComponent(bookingId)}/checkout`,
          null,
          { headers: authHeaders },
        );
        check(checkoutResponse, {
          'mock checkout intent is created': (response) =>
            response.status === 201 &&
            Boolean(jsonResponse(response)?.providerPaymentId),
        });
      }
    }
  }

  sleep(1);
}
