# Event Ticket Booking System

A high-concurrency backend for browsing events, reserving seats, paying, and receiving tickets. The core design goal is **never selling the same seat twice**, even during flash-sale traffic spikes.

| | |
|---|---|
| **Status** | Draft: requirements phase |
| **Version** | 0.1.0 |
| **Architecture** | Modular monolith (API + background workers) |
| **Planned stack** | NestJS (TypeScript), PostgreSQL, Redis, BullMQ, Docker Compose |

---

## Table of Contents

1. [Purpose and Scope](#1-purpose-and-scope)
2. [Actors](#2-actors)
3. [Functional Requirements](#3-functional-requirements)
4. [Non-Functional Requirements](#4-non-functional-requirements)
5. [Business Rules](#5-business-rules)
6. [Booking Lifecycle](#6-booking-lifecycle)
7. [Scale Assumptions](#7-scale-assumptions)
8. [Constraints and Assumptions](#8-constraints-and-assumptions)
9. [Out of Scope](#9-out-of-scope)
10. [Glossary](#10-glossary)
11. [Documentation Map](#11-documentation-map)

---

## 1. Purpose and Scope

**Purpose:** Provide a reliable API for selling tickets to events with limited seating, remaining correct and responsive under heavy simultaneous demand.

**In scope**
- Event and seat management
- Seat reservation with time-limited holds
- Payment processing (via a mock provider, behind an interface)
- Ticket issuance and notifications
- Sales reporting for admins

---

## 2. Actors

| Actor | Description |
|---|---|
| **Guest** | Unauthenticated visitor. Can browse events and seat availability. |
| **Client** | Registered customer. Can browse, reserve, pay, view and cancel own bookings. |
| **Event Owner** | Creates and manages their own events, seat sections, pricing, and reports. |
| **Super Admin** | Has platform-wide management and administrative permissions. |
| **Payment Provider** | External system that sends payment results via webhook. |
| **System (Scheduler)** | Internal workers handling hold expiry, emails, and reports. |

---

## 3. Functional Requirements

**Priority key (MoSCoW):** `M` = Must, `S` = Should, `C` = Could

### 3.1 Authentication and Users (`AUTH`)

| ID | Requirement | Priority |
|---|---|---|
| FR-AUTH-001 | A user can register with email and password. | M |
| FR-AUTH-002 | A user can log in and receive an access token and a refresh token. | M |
| FR-AUTH-003 | A user can refresh an expired access token using a valid refresh token. | M |
| FR-AUTH-004 | A user can log out, which invalidates the refresh token. | S |
| FR-AUTH-005 | The system enforces role-based access (`CLIENT`, `EVENT_OWNER`, `SUPER_ADMIN`). | M |
| FR-AUTH-006 | Passwords are stored hashed (argon2 or bcrypt), never in plain text. | M |

### 3.2 Events (`EVT`)

| ID | Requirement | Priority |
|---|---|---|
| FR-EVT-001 | Event owners can create, update, and cancel their own events (title, venue, date/time, description). Super admins can manage all events. | M |
| FR-EVT-002 | Event owners can define seat sections and price tiers for their own events (e.g. Standard, VIP). | M |
| FR-EVT-003 | Anyone can list events with pagination, filtering (date, venue, category), and search. | M |
| FR-EVT-004 | Anyone can view event details. | M |
| FR-EVT-005 | Event owners can schedule a sale start time for their own events. | S |

### 3.3 Seat Inventory (`INV`)

| ID | Requirement | Priority |
|---|---|---|
| FR-INV-001 | Anyone can view the seat map of an event with each seat's status (`AVAILABLE`, `HELD`, `SOLD`). | M |
| FR-INV-002 | A seat can belong to at most one active booking at any time. | M |
| FR-INV-003 | Held seats are released automatically when the hold expires. | M |

### 3.4 Booking (`BKG`)

| ID | Requirement | Priority |
|---|---|---|
| FR-BKG-001 | A customer can reserve one or more seats (max 6 per booking) for a single event. | M |
| FR-BKG-002 | A reservation holds the seats for 10 minutes. | M |
| FR-BKG-003 | Booking creation accepts an `Idempotency-Key`; repeated requests with the same key return the original result. | M |
| FR-BKG-004 | A customer can view their own bookings and their status. | M |
| FR-BKG-005 | A customer can cancel a booking before the event, subject to the cancellation policy. | S |
| FR-BKG-006 | If any requested seat is unavailable, the whole reservation fails (all-or-nothing). | M |

### 3.5 Payments (`PAY`)

| ID | Requirement | Priority |
|---|---|---|
| FR-PAY-001 | A customer can pay for a reserved booking before its hold expires. | M |
| FR-PAY-002 | The system processes payment results through a webhook endpoint. | M |
| FR-PAY-003 | Webhook handling is idempotent; duplicate deliveries do not cause duplicate side effects. | M |
| FR-PAY-004 | The payment provider is accessed through an interface so providers can be swapped. | M |
| FR-PAY-005 | A payment that arrives after hold expiry is refunded automatically if the seats are no longer available. | S |
| FR-PAY-006 | A cancelled paid booking triggers a refund. | S |

### 3.6 Tickets and Notifications (`TKT`)

| ID | Requirement | Priority |
|---|---|---|
| FR-TKT-001 | A confirmed booking generates one ticket per seat with a unique code. | M |
| FR-TKT-002 | The customer receives a confirmation email after successful payment. | M |
| FR-TKT-003 | The customer receives a notification when a booking expires or is cancelled. | C |
| FR-TKT-004 | A ticket can be validated at entry by its unique code (marked as used once). | C |

### 3.7 Reporting (`RPT`)

| ID | Requirement | Priority |
|---|---|---|
| FR-RPT-001 | Event owners can view tickets sold and revenue for their own events; super admins can view all events. | M |
| FR-RPT-002 | Event owners and super admins can view daily revenue for a date range. | S |
| FR-RPT-003 | Event owners and super admins can export a sales report as CSV. | C |

---

## 4. Non-Functional Requirements

### 4.1 Consistency and Correctness (`CON`)

| ID | Requirement | Target |
|---|---|---|
| NFR-CON-001 | No seat is ever sold or held by two active bookings at once. | **0 oversells** |
| NFR-CON-002 | Correctness is enforced at the database level (constraints), not only in application or cache logic. | Required |
| NFR-CON-003 | A confirmed payment is never lost, even after a crash or restart. | 0 lost payments |

### 4.2 Performance (`PERF`)

| ID | Requirement | Target |
|---|---|---|
| NFR-PERF-001 | Event listing and detail endpoints | p95 < 200 ms |
| NFR-PERF-002 | Seat map endpoint | p95 < 300 ms |
| NFR-PERF-003 | Reservation endpoint under load | p95 < 500 ms |
| NFR-PERF-004 | Sustained load | 1,000 req/s browsing, 200 reservation attempts/s |

### 4.3 Availability and Resilience (`AVL`)

| ID | Requirement | Target |
|---|---|---|
| NFR-AVL-001 | Browsing stays functional if the payment provider or email service is down. | Degrade gracefully |
| NFR-AVL-002 | Failed background jobs are retried with exponential backoff and then moved to a dead-letter queue. | Required |
| NFR-AVL-003 | Loss of Redis must not cause oversells; state is recoverable from the database. | Required |
| NFR-AVL-004 | API availability | 99.9% (target) |

### 4.4 Scalability (`SCL`)

| ID | Requirement |
|---|---|
| NFR-SCL-001 | The API is stateless and horizontally scalable behind a load balancer. |
| NFR-SCL-002 | Workers scale independently from the API. |
| NFR-SCL-003 | Read-heavy endpoints are cached (cache-aside) with defined invalidation. |

### 4.5 Security (`SEC`)

| ID | Requirement |
|---|---|
| NFR-SEC-001 | All endpoints use HTTPS in production. |
| NFR-SEC-002 | Per-user and per-IP rate limiting (token bucket) on all public endpoints, stricter on auth and booking. |
| NFR-SEC-003 | All input is validated; the API rejects malformed requests with clear errors. |
| NFR-SEC-004 | Secrets are loaded from environment variables, never committed. |
| NFR-SEC-005 | Payment webhooks are verified by signature. |
| NFR-SEC-006 | Clients can only access their own bookings; event-owner routes require `EVENT_OWNER`; platform routes require `SUPER_ADMIN`. |

### 4.6 Observability (`OBS`)

| ID | Requirement |
|---|---|
| NFR-OBS-001 | Structured JSON logs with a correlation ID per request. |
| NFR-OBS-002 | Metrics: request latency percentiles, reservation success rate, queue depth, oversell count. |
| NFR-OBS-003 | Health and readiness endpoints (`/health`, `/ready`). |

### 4.7 Maintainability and Quality (`MNT`)

| ID | Requirement |
|---|---|
| NFR-MNT-001 | Modular structure with clear boundaries (auth, events, inventory, booking, payments, notifications, reports). |
| NFR-MNT-002 | Unit and integration tests for core logic; minimum 80% coverage on booking and payment modules. |
| NFR-MNT-003 | A load test (k6) proves the zero-oversell guarantee: 5,000 users competing for 500 seats. |
| NFR-MNT-004 | API documented with OpenAPI/Swagger and kept in sync with the code. |
| NFR-MNT-005 | Database changes are made only through versioned migrations. |
| NFR-MNT-006 | Entire system runs locally with a single `docker compose up`. |

---

## 5. Business Rules

| ID | Rule |
|---|---|
| BR-001 | A booking may contain at most 6 seats. |
| BR-002 | A seat hold lasts 10 minutes from reservation time. |
| BR-003 | Payment is only accepted for bookings in `RESERVED` state. |
| BR-004 | A booking cannot be created for a past or cancelled event, or before the sale start time. |
| BR-005 | Cancellation with refund is allowed up to 48 hours before the event start (adjustable per event). |
| BR-006 | Prices are fixed at reservation time; later price changes do not affect existing bookings. |
| BR-007 | Cancelling an event cancels all its bookings and triggers refunds. |
| BR-008 | Monetary values are stored as integer minor units (cents) with a currency code. |

---

## 6. Booking Lifecycle

```
          reserve                pay ok               issue tickets
 (none) ───────────► RESERVED ───────────► PAID ───────────────────► CONFIRMED
                        │                    │
                        │ hold expires       │ cancel / payment fail
                        ▼                    ▼
                     EXPIRED             CANCELLED ──► (refund if paid)
```

| State | Meaning |
|---|---|
| `RESERVED` | Seats held, awaiting payment (10 min window). |
| `PAID` | Payment confirmed, tickets being issued. |
| `CONFIRMED` | Tickets issued and delivered. Final success state. |
| `EXPIRED` | Hold timed out without payment. Seats released. |
| `CANCELLED` | Cancelled by customer, admin, or payment failure. |

Allowed transitions are enforced in code by a state machine; invalid transitions are rejected.

---

## 7. Scale Assumptions

These numbers drive the design and will be revised after load testing.

| Metric | Assumption |
|---|---|
| Registered users | 1,000,000 |
| Daily active users | 100,000 |
| Hot event demand | 50,000 users in the first minute for 5,000 seats |
| Peak browsing | ~1,000 req/s |
| Peak reservation attempts | ~200 req/s |
| Bookings per year | ~10,000,000 |
| Storage growth | ~10 GB/year (bookings), small relative to throughput needs |
| Read:write ratio | ~50:1 normally, spiking to write-heavy during sales |

**Key insight:** storage is not the bottleneck. **Contention on a small set of hot rows (seats)** is.

---

## 8. Constraints and Assumptions

- Payments use a **mock provider** that simulates success, failure, delay, and duplicate webhooks.
- Email delivery uses a **mock or sandbox** service in development.
- Seats are **individually numbered** (no general-admission quantity mode in v1).
- Single region, single currency (configurable) in v1.
- PostgreSQL is the **source of truth**; Redis is used only for temporary holds, caching, and rate limiting.

---

## 9. Out of Scope (v1)

- Real payment gateway integration
- Mobile or web frontend
- Dynamic pricing and promo codes
- Seat transfer or resale between users
- Multi-region deployment
- Social login (OAuth)
- Waiting-room queue (planned as a stretch goal)

---

## 10. Glossary

| Term | Definition |
|---|---|
| **Hold** | A temporary reservation of a seat while the customer pays. |
| **Idempotency key** | A client-supplied unique key that makes repeated requests safe. |
| **Oversell** | Selling the same seat to more than one customer. Must never happen. |
| **Saga** | A sequence of steps with compensating actions on failure. |
| **Outbox** | A pattern that saves events in the same DB transaction as the data change, then publishes them reliably. |
| **Cache-aside** | The app checks the cache first and loads from the DB on a miss. |
| **ADR** | Architecture Decision Record documenting a key design choice. |

---

## 11. Documentation Map

Planned structure (file names use `kebab-case`; numbered prefixes keep reading order):

```
.
├── README.md
└── docs/
    ├── 01-requirements.md
    ├── 02-scale-estimates.md
    ├── 03-data-model.md
    ├── 04-api-contract.md          # links to openapi.yaml
    ├── 05-architecture.md
    ├── 06-flows/
    │   ├── seat-reservation.md
    │   ├── booking-payment-saga.md
    │   └── hold-expiry.md
    ├── 07-failure-modes.md
    ├── 08-observability-and-testing.md
    └── adr/
        ├── 0001-modular-monolith.md
        ├── 0002-postgres-as-source-of-truth.md
        └── 0003-redis-holds-with-db-constraint.md
```

### Conventions used in this project

| Item | Convention | Example |
|---|---|---|
| Requirement IDs | `TYPE-AREA-NNN` | `FR-BKG-003`, `NFR-PERF-001` |
| Business rule IDs | `BR-NNN` | `BR-002` |
| Documentation files | `kebab-case.md` | `failure-modes.md` |
| ADR files | `NNNN-short-title.md` | `0003-redis-holds-with-db-constraint.md` |
| Top-level project docs | `UPPERCASE.md` | `README.md`, `CONTRIBUTING.md` |
| Booking states | `UPPER_SNAKE_CASE` | `RESERVED` |
| API routes | plural nouns, `kebab-case`, versioned | `/api/v1/bookings` |
| Database tables/columns | `snake_case`, plural tables | `bookings`, `event_id` |
| Code (TypeScript) | `PascalCase` classes, `camelCase` variables, `kebab-case` filenames | `BookingService`, `booking.service.ts` |
| Commits | Conventional Commits | `feat(booking): add seat hold expiry` |

---

## Next Steps

1. Review and adjust these requirements.
2. Write `docs/02-scale-estimates.md` with detailed capacity math.
3. Design the data model and booking state machine.
4. Draft the OpenAPI contract.
