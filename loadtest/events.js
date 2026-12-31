import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const EVENT_ID = __ENV.EVENT_ID || '';
const PAGE = __ENV.PAGE || '1';
const LIMIT = __ENV.LIMIT || '10';

export const options = {
  stages: [
    { duration: '15s', target: 10 },
    { duration: '10m', target: 500 },
    { duration: '15s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.05'],
    http_req_duration: ['p(95)<500'],
  },
};

export default function () {
  const listResponse = http.get(
    `${BASE_URL}/events?page=${encodeURIComponent(PAGE)}&limit=${encodeURIComponent(LIMIT)}`,
    { tags: { name: 'GET /events' } },
  );

  const listOk = check(listResponse, {
    'event list status is 200': (response) => response.status === 200,
  });

  let eventId = EVENT_ID;
  if (!eventId && listOk) {
    try {
      const body = listResponse.json();
      eventId = body?.data?.[0]?.id || '';
    } catch {
      eventId = '';
    }
  }

  if (eventId) {
    const detailResponse = http.get(`${BASE_URL}/events/${encodeURIComponent(eventId)}`, {
      tags: { name: 'GET /events/:id' },
    });

    check(detailResponse, {
      'event detail status is 200': (response) => response.status === 200,
    });
  }

  sleep(1);
}
