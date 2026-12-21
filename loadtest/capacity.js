import http from 'k6/http';
import { check, sleep } from 'k6';

const baseUrl = (__ENV.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const eventId = __ENV.EVENT_ID;
const clientToken = __ENV.CLIENT_ACCESS_TOKEN || __ENV.ACCESS_TOKEN;
const organizerToken = __ENV.ORGANIZER_ACCESS_TOKEN;
const adminToken = __ENV.ADMIN_ACCESS_TOKEN;
const bookingId = __ENV.BOOKING_ID;
const userId = __ENV.USER_ID;
const transactionId = __ENV.TRANSACTION_ID;
const seatId = __ENV.SEAT_ID;
const sectionId = __ENV.SECTION_ID;
const priceTierId = __ENV.PRICE_TIER_ID;
const clientEmail = __ENV.CLIENT_EMAIL;
const clientPassword = __ENV.CLIENT_PASSWORD;
const organizerEmail = __ENV.ORGANIZER_EMAIL;
const organizerPassword = __ENV.ORGANIZER_PASSWORD;
const adminEmail = __ENV.ADMIN_EMAIL;
const adminPassword = __ENV.ADMIN_PASSWORD;
const maxVUs = Number(__ENV.MAX_VUS || 100);
const rampDuration = __ENV.RAMP_DURATION || '1m';
const holdDuration = __ENV.HOLD_DURATION || '3m';

export const options = {
  scenarios: {
    public: {
      executor: 'ramping-vus',
      exec: 'publicTraffic',
      startVUs: 0,
      stages: [
        { duration: rampDuration, target: maxVUs },
        { duration: holdDuration, target: maxVUs },
        { duration: rampDuration, target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.05'],
    http_req_duration: ['p(95)<1500'],
  },
};

function authHeaders(token) {
  return token
    ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    : { 'Content-Type': 'application/json' };
}

function get(path, token, name) {
  return http.get(`${baseUrl}${path}`, {
    headers: authHeaders(token),
    tags: { endpoint: name },
  });
}

function post(path, body, token, name) {
  return http.post(`${baseUrl}${path}`, body == null ? null : JSON.stringify(body), {
    headers: authHeaders(token),
    tags: { endpoint: name },
  });
}

function jsonResponse(response) {
  try {
    return JSON.parse(response.body);
  } catch {
    return null;
  }
}

function login(email, password) {
  if (!email || !password) return null;
  const response = post(
    '/auth/login',
    { email, password },
    null,
    'POST /auth/login',
  );
  return response.status === 201 || response.status === 200
    ? jsonResponse(response)?.accessToken || null
    : null;
}

export function setup() {
  return {
    clientToken: clientToken || login(clientEmail, clientPassword),
    organizerToken: organizerToken || login(organizerEmail, organizerPassword),
    adminToken: adminToken || login(adminEmail, adminPassword),
  };
}

export function publicTraffic(data) {
  const resolvedClientToken = data.clientToken;
  const resolvedOrganizerToken = data.organizerToken;
  const resolvedAdminToken = data.adminToken;

  check(get('/events?page=1&limit=20', null, 'GET /events'), {
    'event list is successful': (r) => r.status === 200,
  });

  if (eventId) {
    check(get(`/events/${encodeURIComponent(eventId)}`, null, 'GET /events/:id'), {
      'event detail is successful': (r) => r.status === 200,
    });
    check(
      get(
        `/events/${encodeURIComponent(eventId)}/seats/map`,
        null,
        'GET /events/:eventId/seats/map',
      ),
      { 'seat map is successful': (r) => r.status === 200 },
    );
    check(
      get(
        `/events/${encodeURIComponent(eventId)}/seats/availability`,
        null,
        'GET /events/:eventId/seats/availability',
      ),
      { 'seat availability is successful': (r) => r.status === 200 },
    );
  }

  if (resolvedClientToken) {
    check(get('/bookings/me?page=1&limit=20', resolvedClientToken, 'GET /bookings/me'), {
      'my bookings is successful': (r) => r.status === 200,
    });
    check(get('/tickets/me?page=1&limit=20', resolvedClientToken, 'GET /tickets/me'), {
      'my tickets is successful': (r) => r.status === 200,
    });
    if (bookingId) {
      check(
        get(
          `/bookings/${encodeURIComponent(bookingId)}`,
          resolvedClientToken,
          'GET /bookings/:bookingId',
        ),
        { 'booking detail is successful': (r) => r.status === 200 },
      );
      check(
        get(
          `/bookings/${encodeURIComponent(bookingId)}/tickets?page=1&limit=20`,
          resolvedClientToken,
          'GET /bookings/:bookingId/tickets',
        ),
        { 'booking tickets is successful': (r) => r.status === 200 },
      );
    }
  }

  if (resolvedOrganizerToken && eventId) {
    check(
      get(
        '/events/manage?page=1&limit=20',
        resolvedOrganizerToken,
        'GET /events/manage',
      ),
      { 'manageable events is successful': (r) => r.status === 200 },
    );
    check(
      get(
        `/events/manage/${encodeURIComponent(eventId)}`,
        resolvedOrganizerToken,
        'GET /events/manage/:id',
      ),
      { 'manageable event detail is successful': (r) => r.status === 200 },
    );
    check(
      get(
        `/events/${encodeURIComponent(eventId)}/seats?page=1&limit=20`,
        resolvedOrganizerToken,
        'GET /events/:eventId/seats',
      ),
      { 'seat management is successful': (r) => r.status === 200 },
    );
    check(
      get(
        `/events/${encodeURIComponent(eventId)}/seat-sections`,
        resolvedOrganizerToken,
        'GET /events/:eventId/seat-sections',
      ),
      { 'seat sections is successful': (r) => r.status === 200 },
    );
    if (sectionId) {
      check(
        get(
          `/events/${encodeURIComponent(eventId)}/seat-sections/${encodeURIComponent(sectionId)}`,
          resolvedOrganizerToken,
          'GET /events/:eventId/seat-sections/:sectionId',
        ),
        { 'seat section detail is successful': (r) => r.status === 200 },
      );
    }
    check(
      get(
        `/events/${encodeURIComponent(eventId)}/price-tiers`,
        resolvedOrganizerToken,
        'GET /events/:eventId/price-tiers',
      ),
      { 'price tiers is successful': (r) => r.status === 200 },
    );
    if (priceTierId) {
      check(
        get(
          `/events/${encodeURIComponent(eventId)}/price-tiers/${encodeURIComponent(priceTierId)}`,
          resolvedOrganizerToken,
          'GET /events/:eventId/price-tiers/:priceTierId',
        ),
        { 'price tier detail is successful': (r) => r.status === 200 },
      );
    }
    if (seatId) {
      check(
        get(
          `/events/${encodeURIComponent(eventId)}/seats/${encodeURIComponent(seatId)}`,
          resolvedOrganizerToken,
          'GET /events/:eventId/seats/:seatId',
        ),
        { 'seat detail is successful': (r) => r.status === 200 },
      );
    }
    check(
      get(
        `/events/${encodeURIComponent(eventId)}/bookings?page=1&limit=20`,
        resolvedOrganizerToken,
        'GET /events/:eventId/bookings',
      ),
      { 'event bookings is successful': (r) => r.status === 200 },
    );
    check(
      get(
        `/events/${encodeURIComponent(eventId)}/tickets?page=1&limit=20`,
        resolvedOrganizerToken,
        'GET /events/:eventId/tickets',
      ),
      { 'event tickets is successful': (r) => r.status === 200 },
    );
    if (userId) {
      check(
        get(
          `/events/${encodeURIComponent(eventId)}/users/${encodeURIComponent(userId)}/tickets?page=1&limit=20`,
          resolvedOrganizerToken,
          'GET /events/:eventId/users/:userId/tickets',
        ),
        { 'event user tickets is successful': (r) => r.status === 200 },
      );
    }
    if (bookingId) {
      check(
        get(
          `/events/${encodeURIComponent(eventId)}/bookings/${encodeURIComponent(bookingId)}`,
          organizerToken,
          'GET /events/:eventId/bookings/:bookingId',
        ),
        { 'event booking detail is successful': (r) => r.status === 200 },
      );
    }
    check(
      get('/owner/wallet', resolvedOrganizerToken, 'GET /owner/wallet'),
      { 'wallet is successful': (r) => r.status === 200 },
    );
    check(
      get(
        '/owner/wallet/transactions?page=1&limit=20',
        resolvedOrganizerToken,
        'GET /owner/wallet/transactions',
      ),
      { 'wallet transactions is successful': (r) => r.status === 200 },
    );
    if (transactionId) {
      check(
        get(
          `/owner/wallet/transactions/${encodeURIComponent(transactionId)}`,
          resolvedOrganizerToken,
          'GET /owner/wallet/transactions/:transactionId',
        ),
        { 'wallet transaction detail is successful': (r) => r.status === 200 },
      );
    }
  }

  if (resolvedAdminToken) {
    check(get('/users?page=1&limit=20', resolvedAdminToken, 'GET /users'), {
      'users list is successful': (r) => r.status === 200,
    });
  }

  if (userId && (resolvedClientToken || resolvedOrganizerToken || resolvedAdminToken)) {
    const token = resolvedAdminToken || resolvedOrganizerToken || resolvedClientToken;
    check(
      get(
        `/users/${encodeURIComponent(userId)}`,
        token,
        'GET /users/:userId',
      ),
      { 'user detail is successful': (r) => r.status === 200 },
    );
  }

  sleep(1);
}
