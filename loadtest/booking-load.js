import http from 'k6/http';
import exec from 'k6/execution';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

// ---------- config (all overridable with env vars) ----------
const baseUrl = (__ENV.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const eventId = __ENV.EVENT_ID;
const accessToken = __ENV.CLIENT_ACCESS_TOKEN || __ENV.ACCESS_TOKEN;
const email = __ENV.CLIENT_EMAIL;
const password = __ENV.CLIENT_PASSWORD;

// MODE=probe  -> quick low-load profiling only (1 user, no load)
// MODE=load   -> the load test (default)
// MODE=all    -> probe first, then the load test
const mode = __ENV.MODE || 'load';
if (!['probe', 'load', 'all'].includes(mode)) {
  throw new Error('MODE must be probe, load or all');
}
const runProbe = mode === 'probe' || mode === 'all';
const runLoad = mode === 'load' || mode === 'all';

const probeIterations = Number(__ENV.PROBE_ITERATIONS || 10);
const probeWindowSeconds = Number(__ENV.PROBE_WINDOW_SECONDS || 60); // used by MODE=all

const targetRate = Number(__ENV.TARGET_RATE || 10); // bookings per second at peak
const rampSeconds = Number(__ENV.RAMP_SECONDS || 30);
const holdSeconds = Number(__ENV.HOLD_SECONDS || 120);
const p95Limit = Number(__ENV.P95_MS || 1500);

const checkoutEnabled = __ENV.ENABLE_CHECKOUT === 'true';
const contentionEnabled = runLoad && __ENV.ENABLE_CONTENTION === 'true';
const contentionVUs = Number(__ENV.CONTENTION_VUS || 20);
const conflictStatus = Number(__ENV.CONFLICT_STATUS || 409);

// Every booking consumes one seat, so seats needed = total bookings planned.
const plannedBookings = runLoad
  ? Math.ceil(targetRate * (rampSeconds + holdSeconds) * 1.05)
  : 0;

const preAllocatedVUs = Math.max(10, Math.ceil(targetRate * 3));
const maxVUs = preAllocatedVUs * 4;

const loadStartOffset = mode === 'all' ? probeWindowSeconds : 0;
const contentionStart = loadStartOffset + rampSeconds * 2 + holdSeconds + 35;

const contentionWins = new Counter('contention_bookings_created');
const contentionRejected = new Counter('contention_bookings_rejected');
const contentionUnexpected = new Counter('contention_bookings_unexpected');
const seatsExhausted = new Counter('seats_exhausted');

const runId = `${Date.now()}`;

// ---------- thresholds ----------
const thresholds = {};

function addThreshold(key, expr) {
  thresholds[key] = [...(thresholds[key] || []), expr];
}

if (runLoad) {
  addThreshold('http_req_failed{endpoint:create_booking}', 'rate<0.05');
  addThreshold('http_req_duration{endpoint:create_booking}', `p(95)<${p95Limit}`);
  addThreshold('dropped_iterations', 'count==0');
  addThreshold('seats_exhausted', 'count==0');
  addThreshold('checks', 'rate>0.99');
  if (checkoutEnabled) {
    addThreshold('http_req_failed{endpoint:checkout}', 'rate<0.05');
    addThreshold('http_req_duration{endpoint:checkout}', `p(95)<${p95Limit}`);
  }
  if (contentionEnabled) {
    // Exactly one request may win the same seat: no double booking.
    addThreshold('contention_bookings_created', 'count==1');
    addThreshold('contention_bookings_unexpected', 'count==0');
  }
}

// Always-passing "dummy" thresholds. k6 only keeps per-tag metrics (the phase
// breakdown below) for tags that appear in a threshold, so this makes them
// available to handleSummary(). They are hidden from the printed results.
const DUMMY_EXPRS = ['max>=0', 'count>=0'];
const PHASE_METRICS = [
  'http_req_duration',
  'http_req_blocked',
  'http_req_connecting',
  'http_req_tls_handshaking',
  'http_req_sending',
  'http_req_waiting',
  'http_req_receiving',
];

const endpointsInUse = ['setup_seat_map'];
if (!accessToken && email && password) endpointsInUse.push('login');
if (runProbe) endpointsInUse.push('probe_seat_map', 'probe_booking');
if (runLoad) endpointsInUse.push('create_booking');
if (runLoad && checkoutEnabled) endpointsInUse.push('checkout');
if (contentionEnabled) endpointsInUse.push('contention_booking');

for (const ep of endpointsInUse) {
  addThreshold(`http_reqs{endpoint:${ep}}`, 'count>=0');
  for (const metric of PHASE_METRICS) {
    addThreshold(`${metric}{endpoint:${ep}}`, 'max>=0');
  }
}

// ---------- scenarios ----------
const scenarios = {};

if (runProbe) {
  // One user, no concurrency: shows what a request costs WITHOUT load.
  scenarios.latency_probe = {
    executor: 'per-vu-iterations',
    exec: 'latencyProbe',
    vus: 1,
    iterations: probeIterations,
    maxDuration: mode === 'all' ? `${probeWindowSeconds}s` : '5m',
  };
}

if (runLoad) {
  scenarios.create_bookings = {
    executor: 'ramping-arrival-rate',
    exec: 'createBooking',
    startTime: `${loadStartOffset}s`,
    startRate: 0,
    timeUnit: '1s',
    preAllocatedVUs,
    maxVUs,
    stages: [
      { duration: `${rampSeconds}s`, target: targetRate },
      { duration: `${holdSeconds}s`, target: targetRate },
      { duration: `${rampSeconds}s`, target: 0 },
    ],
    gracefulStop: '30s',
  };
}

if (contentionEnabled) {
  scenarios.seat_contention = {
    executor: 'per-vu-iterations',
    exec: 'seatContention',
    vus: contentionVUs,
    iterations: 1,
    startTime: `${contentionStart}s`,
    maxDuration: '1m',
  };
}

export const options = { scenarios, thresholds };

// ---------- helpers ----------
function jsonResponse(response) {
  try {
    return JSON.parse(response.body);
  } catch {
    return null;
  }
}

function login() {
  if (!email || !password) return null;

  const response = http.post(
    `${baseUrl}/auth/login`,
    JSON.stringify({ email, password }),
    {
      headers: { 'Content-Type': 'application/json' },
      tags: { endpoint: 'login' },
    },
  );

  if (response.status !== 200 && response.status !== 201) return null;
  return jsonResponse(response)?.accessToken || null;
}

function bookingUrl() {
  return `${baseUrl}/events/${encodeURIComponent(eventId)}/bookings`;
}

function seatMapUrl() {
  return `${baseUrl}/events/${encodeURIComponent(eventId)}/seats/map`;
}

function postBooking(token, seatId, idempotencyKey, tag, extraParams) {
  return http.post(bookingUrl(), JSON.stringify({ seatIds: [seatId] }), {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    tags: { endpoint: tag },
    ...(extraParams || {}),
  });
}

// ---------- setup ----------
export function setup() {
  if (!eventId) throw new Error('EVENT_ID is required');
  if (runLoad && !(targetRate > 0)) throw new Error('TARGET_RATE must be > 0');

  const token = accessToken || login();
  if (!token) {
    throw new Error(
      'Provide CLIENT_ACCESS_TOKEN/ACCESS_TOKEN or CLIENT_EMAIL/CLIENT_PASSWORD',
    );
  }
  if (checkoutEnabled && __ENV.PAYMOB_MODE !== 'mock') {
    throw new Error(
      'Set PAYMOB_MODE=mock in the API and k6 environments before checkout load tests',
    );
  }

  const seatMapResponse = http.get(seatMapUrl(), {
    tags: { endpoint: 'setup_seat_map' },
  });
  if (
    !check(seatMapResponse, {
      'seat map is available': (r) => r.status === 200,
    })
  ) {
    throw new Error(
      `Could not load seat map: GET ${seatMapUrl()} returned HTTP ` +
        `${seatMapResponse.status} ${seatMapResponse.body || '(empty response)'}`,
    );
  }

  const seatMap = jsonResponse(seatMapResponse);
  const availableSeatIds = (Array.isArray(seatMap) ? seatMap : [])
    .flatMap((section) => section.rows || [])
    .flatMap((row) => row.seats || [])
    .filter((seat) => seat.status === 'AVAILABLE')
    .map((seat) => seat.id);

  const probeCount = runProbe ? probeIterations : 0;
  const contentionCount = contentionEnabled ? 1 : 0;
  const needed = probeCount + plannedBookings + contentionCount;

  if (availableSeatIds.length < needed) {
    throw new Error(
      `Need ${needed} available seats (probe ${probeCount} + load ${plannedBookings}` +
        `${contentionEnabled ? ' + 1 contention' : ''}); found ${availableSeatIds.length}. ` +
        `Lower TARGET_RATE/HOLD_SECONDS/PROBE_ITERATIONS or reset/seed more seats.`,
    );
  }

  console.log(
    `setup: ${availableSeatIds.length} available seats; probe=${probeCount}, ` +
      `load=${plannedBookings}, contention=${contentionCount}; first seat id=${JSON.stringify(availableSeatIds[0])}`,
  );

  // Each scenario gets its own slice so seats never overlap.
  return {
    token,
    probeSeatIds: availableSeatIds.slice(0, probeCount),
    seatIds: availableSeatIds.slice(probeCount, probeCount + plannedBookings),
    contentionSeatId: contentionEnabled
      ? availableSeatIds[probeCount + plannedBookings]
      : null,
  };
}

// ---------- scenario: low-load latency probe ----------
// One user, one request at a time. Compares a cheap read with a booking
// to separate "network/infrastructure is slow" from "the booking handler is slow".
export function latencyProbe(data) {
  const n = exec.scenario.iterationInTest;

  const readResponse = http.get(seatMapUrl(), {
    tags: { endpoint: 'probe_seat_map' },
  });
  check(readResponse, { 'probe: seat map ok': (r) => r.status === 200 });

  const seatId = data.probeSeatIds[n];
  if (seatId === undefined || seatId === null) {
    console.error(
      `probe: no seat for iteration ${n} (setup provided ${data.probeSeatIds.length} probe seats)`,
    );
    check(null, { 'probe: had a seat to book': () => false });
  } else {
    const bookingResponse = postBooking(
      data.token,
      seatId,
      `booking-probe-${runId}-${n}`,
      'probe_booking',
    );
    check(bookingResponse, { 'probe: booking created': (r) => r.status === 201 });
  }

  sleep(0.5);
}

// ---------- scenario: steady booking load ----------
export function createBooking(data) {
  const n = exec.scenario.iterationInTest;
  const seatId = data.seatIds[n];

  if (!seatId) {
    seatsExhausted.add(1);
    return;
  }

  const response = postBooking(
    data.token,
    seatId,
    `booking-load-${runId}-${n}`,
    'create_booking',
  );

  const created = check(response, {
    'booking was created': (r) => r.status === 201,
  });
  if (!created) return;

  const bookingId = jsonResponse(response)?.data?.bookingId;
  check(bookingId, {
    'booking response contains bookingId': (value) => Boolean(value),
  });

  if (checkoutEnabled && bookingId) {
    const checkoutResponse = http.post(
      `${baseUrl}/bookings/${encodeURIComponent(bookingId)}/checkout`,
      null,
      {
        headers: { Authorization: `Bearer ${data.token}` },
        tags: { endpoint: 'checkout' },
      },
    );

    check(checkoutResponse, {
      'mock checkout was created': (r) =>
        r.status === 201 && Boolean(jsonResponse(r)?.providerPaymentId),
    });
  }
}

// ---------- scenario: many users race for ONE seat ----------
// Correct behaviour: exactly one 201, everyone else gets 409.
export function seatContention(data) {
  const response = postBooking(
    data.token,
    data.contentionSeatId,
    `booking-contention-${runId}-${__VU}`,
    'contention_booking', // kept out of create_booking thresholds
    // 409 is the expected loser response, don't count it as http_req_failed
    { responseCallback: http.expectedStatuses(201, conflictStatus) },
  );

  if (response.status === 201) contentionWins.add(1);
  else if (response.status === conflictStatus) contentionRejected.add(1);
  else contentionUnexpected.add(1);
}

// ---------- summary with latency breakdown ----------
const PHASE_COLUMNS = [
  ['blocked', 'http_req_blocked'],
  ['connect', 'http_req_connecting'],
  ['tls', 'http_req_tls_handshaking'],
  ['send', 'http_req_sending'],
  ['WAIT', 'http_req_waiting'],
  ['recv', 'http_req_receiving'],
];

function metricValue(data, metric, endpoint, stat) {
  // An endpoint that sent no requests has empty (zero) metrics: treat as missing.
  if (!counterValue(data, `http_reqs{endpoint:${endpoint}}`)) return undefined;
  const m = data.metrics[`${metric}{endpoint:${endpoint}}`];
  return m && m.values ? m.values[stat] : undefined;
}

function fmt(v, digits) {
  return v === undefined || v === null || Number.isNaN(v)
    ? '-'
    : Number(v).toFixed(digits === undefined ? 0 : digits);
}

function counterValue(data, name) {
  const m = data.metrics[name];
  return m && m.values ? m.values.count : undefined;
}

export function handleSummary(data) {
  const lines = [];
  const line = (s) => lines.push(s === undefined ? '' : s);

  line();
  line(`===== BOOKING TEST SUMMARY (MODE=${mode}) =====`);

  // --- thresholds (hide the internal always-passing ones) ---
  const thresholdLines = [];
  for (const [name, m] of Object.entries(data.metrics)) {
    if (!m.thresholds) continue;
    for (const [expr, result] of Object.entries(m.thresholds)) {
      if (DUMMY_EXPRS.includes(expr)) continue;
      const ok = typeof result === 'object' ? result.ok : !result;
      thresholdLines.push(`  ${ok ? '✓' : '✗'} ${name}   ${expr}`);
    }
  }
  if (thresholdLines.length) {
    line();
    line('Thresholds');
    thresholdLines.forEach((l) => line(l));
  }

  // --- checks + counters ---
  const checks = data.metrics.checks && data.metrics.checks.values;
  if (checks) {
    line();
    line(`Checks: ${fmt(checks.rate * 100, 2)}% passed (${checks.passes} ok / ${checks.fails} failed)`);
  }
  const counters = [
    'contention_bookings_created',
    'contention_bookings_rejected',
    'contention_bookings_unexpected',
    'seats_exhausted',
    'dropped_iterations',
  ];
  const counterLines = counters
    .map((c) => [c, counterValue(data, c)])
    .filter(([, v]) => v !== undefined);
  if (counterLines.length) {
    line();
    counterLines.forEach(([c, v]) => line(`  ${c}: ${v}`));
  }

  // --- where does the time go? ---
  line();
  line('Where the time goes (ms). "WAIT" = time the server took before sending the first byte.');
  const header =
    'endpoint'.padEnd(20) +
    'reqs'.padStart(6) +
    'avg'.padStart(8) +
    'p95'.padStart(8) +
    ' |' +
    PHASE_COLUMNS.map(([label]) => label.padStart(8)).join('') +
    '   WAIT p95'.padStart(11);
  line(header);
  line('-'.repeat(header.length));

  for (const ep of endpointsInUse) {
    const reqs = counterValue(data, `http_reqs{endpoint:${ep}}`);
    if (!reqs) continue;
    const row =
      ep.padEnd(20) +
      String(reqs).padStart(6) +
      fmt(metricValue(data, 'http_req_duration', ep, 'avg')).padStart(8) +
      fmt(metricValue(data, 'http_req_duration', ep, 'p(95)')).padStart(8) +
      ' |' +
      PHASE_COLUMNS.map(([, metric]) =>
        fmt(metricValue(data, metric, ep, 'avg'), 1).padStart(8),
      ).join('') +
      fmt(metricValue(data, 'http_req_waiting', ep, 'p(95)')).padStart(11);
    line(row);
  }

  // --- automatic reading of the numbers ---
  const readWait =
    metricValue(data, 'http_req_waiting', 'probe_seat_map', 'avg') ??
    metricValue(data, 'http_req_waiting', 'setup_seat_map', 'avg');
  const probeWait = metricValue(data, 'http_req_waiting', 'probe_booking', 'avg');
  const loadWait = metricValue(data, 'http_req_waiting', 'create_booking', 'avg');
  const bookingConnect =
    (metricValue(data, 'http_req_connecting', 'probe_booking', 'avg') || 0) +
    (metricValue(data, 'http_req_tls_handshaking', 'probe_booking', 'avg') || 0);

  const findings = [];

  if (readWait !== undefined) {
    if (readWait >= 800) {
      findings.push(
        `A simple read (seat map) already waits ${fmt(readWait)} ms on the server. ` +
          'Slowness is not specific to booking: suspect network distance to the API/DB, a cold or overloaded host, or a heavy seat-map query.',
      );
    } else if (readWait < 300) {
      findings.push(
        `A simple read waits only ${fmt(readWait)} ms, so the server and network are fine for light work. The slowness is inside the booking handler.`,
      );
    } else {
      findings.push(`A simple read waits ${fmt(readWait)} ms on the server (baseline).`);
    }
  }

  if (probeWait !== undefined && readWait !== undefined) {
    findings.push(
      `One booking with no load waits ${fmt(probeWait)} ms: about ${fmt(probeWait - readWait)} ms more than the read. That extra is the booking work (DB writes, transaction, external calls).`,
    );
  }

  if (probeWait !== undefined && loadWait !== undefined && probeWait > 0) {
    const ratio = loadWait / probeWait;
    if (ratio > 1.5) {
      findings.push(
        `Under load, booking WAIT is ${fmt(loadWait)} ms vs ${fmt(probeWait)} ms alone (${fmt(ratio, 1)}x). Latency grows with load: look at connection pool size, transaction length, lock contention or CPU.`,
      );
    } else {
      findings.push(
        `Under load, booking WAIT is ${fmt(loadWait)} ms vs ${fmt(probeWait)} ms alone (${fmt(ratio, 1)}x). It barely changes with load, which points to a fixed cost per request, not a capacity limit.`,
      );
    }
  }

  if (bookingConnect > 200) {
    findings.push(
      `Connection setup (connect + TLS) averages ${fmt(bookingConnect)} ms per booking. Check keep-alive, proxy/TLS configuration and network distance.`,
    );
  }

  if (findings.length) {
    line();
    line('What this suggests');
    findings.forEach((f) => line(`  - ${f}`));
    line();
    line(
      '  k6 sees the server only from outside. To find WHICH step inside the handler is slow, use the server-side profiler (PROFILE=true).',
    );
  }

  line();

  return {
    stdout: lines.join('\n'),
    'profile-summary.json': JSON.stringify(data, null, 2),
  };
}