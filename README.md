# Event Ticketing System

A NestJS API for event discovery, seat inventory, reservations, Paymob checkout,
and event-organizer wallets. The API uses PostgreSQL through Prisma ORM 7 and
Redis for public event caching.

## Features

- **Authentication and roles:** email/password registration and login, Google
  OAuth for clients and organizers, refresh-token revocation on logout, and
  role-based authorization for clients, event owners, and super admins.
- **Event management:** owners create draft events, set sale and cancellation
  dates, publish events, manage their own events, and cancel them. Super admins
  can manage events across owners.
- **Event discovery:** public event lists and details with pagination and
  filters for text, venue, category, and start date. Public event responses are
  cached in Redis and invalidated when event data changes.
- **Pricing and inventory:** event owners manage seat sections, price tiers,
  and seats. Public seat maps and availability counts show seats as
  `AVAILABLE`, `HELD`, or `SOLD`.
- **Bookings:** clients reserve available seats, view their bookings, and
  cancel reserved bookings or request a refund for confirmed bookings before
  the event cancellation deadline. Booking creation requires an
  `Idempotency-Key` header and records the request in the database.
- **Payments:** clients can create a Paymob checkout intention. A shared
  `/payment/paymob/webhook` endpoint verifies payment and refund webhooks using
  Paymob's HMAC and records deliveries to prevent duplicate processing.
- **Organizer wallets and ledger:** one EGP wallet per organizer, with
  available and pending balances. Successful payment webhooks credit the
  organizer and create a `SALE` ledger entry. Refund webhooks debit the wallet
  and create a `REFUND` entry.
- **User administration:** authorized users can view their own profile;
  super admins can list users.
- **Validation and persistence:** request DTOs are transformed and validated
  globally; database operations use Prisma and transactions where related
  records must change together.
- **Email notifications:** event creation, cancellation, and expired booking
  notices are queued with BullMQ and delivered through SMTP. Configure
  `REDIS_URL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, and
  `SMTP_FROM`; the worker retries failed email jobs with exponential backoff.

Amounts are stored as integer minor units, not floating-point values. The
organizer wallet currently supports EGP only.

## Booking and payment lifecycle

1. An event owner creates an event, sections, price tiers, and seats, then
   publishes the event.
2. A client selects available seats and creates a booking. The booking and seat
   holds are written transactionally.
3. The client starts checkout. Paymob's payment webhook verifies the event,
   confirms the booking and seats, credits the organizer wallet, and records
   the sale.
4. A client can request cancellation of a confirmed booking only if its event
   has a cancellation deadline and the request arrives strictly before it. The
   API prevents duplicate refund requests and submits a Paymob refund using the
   charge transaction ID recorded by the successful payment webhook.
5. Refund submission is asynchronous: the booking remains confirmed and seats
   remain sold while Paymob processes the request. The shared webhook updates
   the wallet and payment; a full cumulative refund cancels the booking and
   releases seats and tickets. A failed refund webhook makes the payment
   eligible for another request.

## Roles

| Role | Main capabilities |
| --- | --- |
| `CLIENT` | Browse events and seat availability, reserve seats, pay, and view/cancel own bookings |
| `EVENT_OWNER` | Create/manage own events, sections, price tiers, seats, bookings, wallet, and wallet transactions |
| `SUPER_ADMIN` | Manage events and bookings across owners and list users |

Most protected endpoints require `Authorization: Bearer <access-token>`.
Public event discovery, seat maps/availability, registration, login, OAuth
entrypoints, and the Paymob webhook do not require a bearer token. Admin
accounts are not created through public registration; provision them through a
controlled administrative process.

## Error responses

HTTP errors use a consistent JSON shape:

```json
{
  "statusCode": 503,
  "error": "Service Unavailable",
  "message": "Database is currently unavailable",
  "timestamp": "2026-12-20T23:59:00.000Z",
  "path": "/events"
}
```

Existing domain and validation errors retain their HTTP status and message.
Common Prisma constraint errors are mapped to client-safe `400`, `404`, or
`409` responses. Database, Redis, and upstream connection failures return
`503`; upstream HTTP failures return `502`. Unexpected server errors return a
generic `500` message, with details written to server logs rather than returned
to clients.

## API overview

Routes are mounted at the root; there is no global `/api` prefix.

### Authentication and users

| Method and path | Access | Purpose |
| --- | --- | --- |
| `POST /auth/register` | Public | Register a client |
| `POST /auth/organizer/register` | Public | Register an event owner |
| `POST /auth/login` | Public | Password login; returns user and access/refresh tokens |
| `POST /auth/logout` | Authenticated | Revoke the supplied refresh token |
| `GET /auth/google`, `GET /auth/google/callback` | Public OAuth flow | Client Google sign-in |
| `GET /auth/organizer/google`, `GET /auth/organizer/google/callback` | Public OAuth flow | Organizer Google sign-in |
| `GET /users/:userId` | Owner or super admin | Get an authorized user's profile |
| `GET /users` | Super admin | Paginated user list |

The application issues refresh tokens and supports revocation on logout; a
refresh-token exchange endpoint is not currently exposed.

### Events, pricing, sections, and seats

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /events` | Public | List scheduled/on-sale events; supports `page`, `limit`, `search`, `venue`, `category`, `startsAtFrom`, and `startsAtTo` |
| `GET /events/:id` | Public | Get a public event |
| `POST /events` | Owner or super admin | Create a draft event |
| `GET /events/manage`, `GET /events/manage/:id` | Owner or super admin | List/get manageable events |
| `PATCH /events/:id` | Owner or super admin | Update event details or status |
| `PATCH /events/:id/cancel` | Owner or super admin | Cancel an event |
| `DELETE /events/:id` | Owner or super admin | Delete an event only if it has no bookings |
| `/events/:eventId/price-tiers` | Owner or super admin | `POST`, `GET`, `GET /:priceTierId`, `PATCH /:priceTierId`, and `DELETE /:priceTierId` |
| `/events/:eventId/seat-sections` | Owner or super admin | `POST`, `GET`, `GET /:sectionId`, `PATCH /:sectionId`, and `DELETE /:sectionId` |
| `/events/:eventId/seats/map` | Public | Get the public seat map |
| `/events/:eventId/seats/availability` | Public | Get available/held/sold counts by section |
| `/events/:eventId/seats` | Owner or super admin | `POST` to create seats; `GET` to list/manageable seats |
| `/events/:eventId/seats/:seatId` | Owner or super admin | `GET`, `PATCH`, or `DELETE` a seat |
| `/events/:eventId/seats/price-tier` | Owner or super admin | Change a group of seats' price tier |
| `/events/:eventId/seats/sections/:sectionId/rows/:rowLabel` | Owner or super admin | Delete a row of seats |
| `/events/:eventId/seats/sections/:sectionId` | Owner or super admin | Delete seats in a section |

Price tiers with assigned seats cannot be changed or deleted. Events with
bookings cannot be deleted; cancel them instead.

### Bookings and payments

| Method and path | Access | Purpose |
| --- | --- | --- |
| `POST /events/:eventId/bookings` | Client | Reserve seats; requires an `Idempotency-Key` header |
| `GET /bookings/me` | Authenticated | List the caller's bookings |
| `GET /bookings/:bookingId` | Client or super admin | Get a booking |
| `GET /events/:eventId/bookings` | Owner or super admin | List bookings for an event |
| `GET /events/:eventId/bookings/:bookingId` | Owner or super admin | Get an event booking |
| `PATCH /bookings/:bookingId/cancel` | Client or super admin | Cancel a reserved booking, or request a refund for a confirmed booking before the event cancellation deadline |
| `POST /bookings/:bookingId/checkout` | Client | Create a Paymob checkout intention |
| `POST /payment/paymob/webhook` | Public; HMAC-verified | Process payment or refund events on the same route |

### Organizer wallet

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /owner/wallet` | Event owner | Get available and pending balances |
| `POST /owner/wallet` | Event owner | Create the organizer's wallet if needed |
| `GET /owner/wallet/transactions` | Event owner | List the caller's wallet ledger |
| `GET /owner/wallet/transactions/:transactionId` | Event owner | Get one of the caller's ledger entries |

## Requirements

- Node.js 20 or newer and npm.
- PostgreSQL 16 (the included Compose file uses PostgreSQL 16).
- Redis 7 (the included Compose file uses Redis 7).
- Paymob credentials for live checkout; Google OAuth credentials to use Google
  sign-in.

## Configure the environment

Create a local `.env` from the safe template:

```powershell
Copy-Item .env.example .env
```

Replace placeholders before using external services. `.env.example` contains
only placeholders and is safe to commit; `.env` is ignored by Git.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string used by Prisma |
| `REDIS_URL` | Redis connection string; defaults to `redis://localhost:6379` |
| `PORT` | HTTP port; defaults to `5000` |
| `JWT_SECRET` | Root secret used to derive access/refresh signing keys |
| `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET` | Optional separate token signing keys |
| `ACCESS_TOKEN_EXPIRES_IN`, `REFRESH_TOKEN_EXPIRES_IN` | Token lifetimes; defaults are `15m` and `7d` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth client credentials |
| `GOOGLE_CALLBACK_URL` | Client OAuth callback URL |
| `GOOGLE_ORGANIZER_CALLBACK_URL` | Organizer OAuth callback URL |
| `PAYMOB_MODE` | `mock` for development/tests or `live` for Paymob |
| `PAYMOB_INTEGRATION_ID` | Paymob payment integration ID or configured integration name |
| `SECRET_KEY`, `PUBLIC_KEY` | Paymob API/webhook and checkout credentials |
| `FRONTEND_URL` | Base URL used to construct the checkout success redirect |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | PostgreSQL container settings for Docker Compose |

The Google strategies read their settings at application startup. Configure all
Google variables even if you are not exercising OAuth; use real credentials
only when testing the OAuth flow.

`PAYMOB_MODE=mock` is accepted only when `NODE_ENV` is `development` or `test`.
Mock checkout creates a local pending payment intent and does not simulate a
successful payment or refund webhook. Do not use mock mode in production.

### Paymob webhook setup and current limitations

Register the public URL
`https://<your-api-host>/payment/paymob/webhook` as the transaction callback in
Paymob. The webhook validates Paymob's HMAC with `SECRET_KEY` before changing
payment or booking data. The cancellation endpoint submits confirmed-booking
refunds to Paymob. Keep the booking confirmed until Paymob's successful refund
webhook is received; that callback finalizes wallet accounting and releases the
seats and tickets.

**Before enabling live checkout:** the checkout code currently hard-codes its
`notification_url` to a development tunnel. `PAYMOB_TRANSACTION_CALLBACK` is
not currently read by the application. Update the checkout configuration to
use your deployed public webhook URL before going live.

## Run locally

Start PostgreSQL and Redis with Docker, while running the API on the host:

```powershell
Copy-Item .env.example .env
docker compose up -d db redis
npm ci
npm run prisma:generate
npx prisma migrate deploy
npm run start:dev
```

With the example configuration, the API listens on `http://localhost:5000`.
Set `DATABASE_URL` in `.env` to a local PostgreSQL connection and set
`REDIS_URL` if Redis is not available at its default address.

To run the API in Docker Compose instead, use `PORT=3000` and change the
database host in `DATABASE_URL` from `localhost` to `db` (the Compose service
name), then run:

```powershell
docker compose up -d db redis
docker compose run --rm api npx prisma migrate deploy
docker compose up --build api
```

## Database migrations

- `npm run prisma:generate` regenerates the Prisma client after schema changes.
- `npx prisma migrate deploy` applies committed migrations in a target
  environment.
- `npx prisma migrate dev --name <description>` creates and applies a
  development migration.

Commit schema changes and their migration together. Back up production data
before applying migrations, review generated SQL, and do not use database-reset
or data-loss commands against production.

## Run, test, and lint

```powershell
npm run start:dev       # development with watch mode
npm run build           # production build
npm run start:prod      # run the compiled application
npm test                # unit tests (Vitest)
npm run test:cov        # unit tests with coverage
npm run test:e2e        # HTTP end-to-end tests
npm run lint            # Oxlint
npm run format          # Prettier across src/ and test/
```

Unit tests live beside their services as `*.spec.ts`. Run selected tests with:

```powershell
npx vitest run src\Booking\booking.service.spec.ts src\Payment\walletPayment\walletPayment.service.spec.ts
```

The end-to-end suite requires `E2E_DATABASE_URL` pointing to a dedicated
PostgreSQL database whose name contains `test` or `e2e`. It fails closed if the
variable is missing or the database name is unsafe, and uses that URL as
`DATABASE_URL`. Apply migrations to that database before running the suite:

```powershell
$env:E2E_DATABASE_URL = "postgresql://user:password@localhost:5432/events_e2e?schema=public"
$env:DATABASE_URL = $env:E2E_DATABASE_URL
npx prisma migrate deploy
npm run test:e2e
```

The suite creates uniquely named users and records and removes only its own
test data. Never use production credentials or a production database for tests.
When testing a real Paymob sandbox intention, set `E2E_PAYMOB_MODE=sandbox` and
provide `E2E_PAYMOB_SECRET_KEY`, `E2E_PAYMOB_PUBLIC_KEY`, and
`E2E_PAYMOB_INTEGRATION_ID`. Sandbox mode creates an intention only; it does not
charge a card.

## Load testing

The included k6 scenario exercises public event discovery, seat maps,
availability, and booking creation. It optionally creates mock checkout
intentions. Use a disposable local database and a dedicated on-sale test event
with enough available seats; load tests create booking records.

Start the API with mock checkout enabled:

```powershell
$env:NODE_ENV = "development"
$env:PAYMOB_MODE = "mock"
npm run start:dev
```

In another terminal:

```powershell
$env:BASE_URL = "http://localhost:5000"
$env:EVENT_ID = "<on-sale local event ID>"
$env:ACCESS_TOKEN = "<access token for a local client>"
$env:VUS = "25"
$env:DURATION = "5m"
$env:ENABLE_CHECKOUT = "true"
$env:PAYMOB_MODE = "mock"
npm run loadtest
```

Leave `ENABLE_CHECKOUT` unset to test browsing and booking without creating
payment intents. Never point the load test at production.

### Full capacity ladder

`capacity.js` runs a ramping-user test across public and role-aware read
endpoints. It is intended for a disposable environment, not for production.
The ramp starts at 0 VUs, rises to `MAX_VUS`, holds, and ramps down.

```powershell
$env:BASE_URL = "http://localhost:5000"
$env:EVENT_ID = "<local event ID>"
$env:CLIENT_ACCESS_TOKEN = "<local client access token>"
$env:ORGANIZER_ACCESS_TOKEN = "<local owner access token>"
$env:ADMIN_ACCESS_TOKEN = "<optional local super-admin access token>"
$env:CLIENT_EMAIL = "<optional client login email>"
$env:CLIENT_PASSWORD = "<optional client login password>"
$env:ORGANIZER_EMAIL = "<optional organizer login email>"
$env:ORGANIZER_PASSWORD = "<optional organizer login password>"
$env:ADMIN_EMAIL = "<optional super-admin login email>"
$env:ADMIN_PASSWORD = "<optional super-admin login password>"
$env:BOOKING_ID = "<optional booking ID>"
$env:USER_ID = "<optional user ID>"
$env:SEAT_ID = "<optional seat ID>"
$env:SECTION_ID = "<optional seat-section ID>"
$env:PRICE_TIER_ID = "<optional price-tier ID>"
$env:MAX_VUS = "100"
$env:RAMP_DURATION = "1m"
$env:HOLD_DURATION = "3m"
npm run loadtest:capacity
```

The result reports aggregate RPS and p95/p99 latency. Use `--out json=...`
for repeatable machine-readable evidence:

```powershell
k6 run --out json=capacity-summary.json loadtest/capacity.js
```

### Booking creation capacity test

Use `booking-load.js` to measure `POST /events/:eventId/bookings`. It requires
one available seat per VU, creates at most one booking per VU, and uses a
unique idempotency key for repeat safety.

```powershell
$env:BASE_URL = "http://localhost:5000"
$env:EVENT_ID = "<on-sale local event ID>"
$env:CLIENT_ACCESS_TOKEN = "<local client access token>"
$env:MAX_VUS = "25"
$env:RAMP_DURATION = "30s"
$env:HOLD_DURATION = "2m"
npm run loadtest:booking
```

Make sure `BASE_URL` exactly matches the running API. The host process uses
port `5000` by default, while Docker Compose API configuration uses port
`3000`. For example:

```powershell
$env:BASE_URL = "http://localhost:5000" # host-run API
# or
$env:BASE_URL = "http://localhost:3000" # docker compose API
```

For login instead of an access token:

```powershell
$env:CLIENT_EMAIL = "<local client email>"
$env:CLIENT_PASSWORD = "<local client password>"
```

Optional mock checkout:

```powershell
$env:ENABLE_CHECKOUT = "true"
$env:PAYMOB_MODE = "mock"
```

Run this only against disposable test data. Increase `MAX_VUS` by ladder
(10, 25, 50, 100) and ensure the event has at least that many available seats.

To find the practical capacity, repeat the run with increasing `MAX_VUS`
(for example 10, 25, 50, 100, 200). Record the highest load where error rate
remains below 5%, p95 remains below 1500 ms, CPU and memory stay healthy,
PostgreSQL connection usage does not saturate, and Redis/PostgreSQL latency
stays stable. The successful peak is a capacity estimate for that exact
environment, not a general system limit.

## Production-readiness notes

- The booking hold-expiry service exists, but it is not currently registered
  with Nest's scheduler. Do not rely on automatic stale-hold cleanup until the
  scheduled provider is wired and tested.
- Booking creation stores idempotency records, but the existing response
  replay lookup is not active. Repeating a request with the same key is not
  guaranteed to replay the original response; complete and test replay handling
  before relying on automatic client retries.
- The database connection service currently logs its connection URL at
  startup. Remove or sanitize that log before production deployment so
  credentials are not written to application logs.
- Configure HTTPS, restrict production database/network access, rotate secrets,
  and keep `.env` out of source control and build artifacts.
- Monitor the shared Paymob webhook for rejected HMACs, duplicate deliveries,
  and failed processing. Do not disable signature verification to troubleshoot
  callbacks.
