

## 1. Component diagram

```mermaid
flowchart TB
    Client["Web / mobile clients<br/>customer and admin"]
    PayProv["Payment provider<br/>external"]
    LB["Load balancer<br/>TLS, rate limiting, routing"]

    subgraph API["API application: stateless modular monolith"]
        direction TB
        Auth["Auth<br/>JWT, roles"]
        Events["Events<br/>CRUD, search"]
        Inventory["Inventory<br/>seats, holds"]
        Booking["Booking<br/>state machine, saga"]
        Payments["Payments<br/>PaymentProvider interface"]
        Notifications["Notifications<br/>Mailer interface"]
        Reports["Reports<br/>sales queries"]
        Obs["Observability<br/>logs, metrics, health"]
        MW["Middleware: auth guard, validation,<br/>idempotency, outbox writer"]
    end

    PG[("PostgreSQL<br/>source of truth")]
    Redis[("Redis<br/>holds, cache, rate limits")]
    Queue[["Job queue<br/>BullMQ on Redis"]]
    Workers["Workers<br/>expiry, email, reports, outbox relay"]
    Email["Email service<br/>external"]

    Client --> LB
    PayProv -.->|webhook| LB
    LB --> API
    Payments -.->|charge request| PayProv
    API --> PG
    API --> Redis
    API -.->|enqueue jobs| Queue
    Queue -.-> Workers
    Workers --> PG
    Workers -.-> Email
```

**Legend:** solid arrow = synchronous call, dashed arrow = asynchronous call or event.

---

## 2. Component table

| Component | Responsibility | Requirements served |
|---|---|---|
| **Load balancer** | TLS termination, routing, coarse rate limiting, distributes traffic across API instances | NFR-SEC-001, NFR-SEC-002, NFR-SCL-001 |
| **Auth** | Registration, login, token refresh, logout, role checks (`CLIENT`, `EVENT_OWNER`, `SUPER_ADMIN`) | FR-AUTH-001 to 006, NFR-SEC-006 |
| **Events** | Event and price-tier CRUD, listing, search, pagination, cache-aside for listings | FR-EVT-001 to 005, NFR-PERF-001, NFR-SCL-003 |
| **Inventory** | Seat map, seat status, atomic seat holds with TTL, hold release | FR-INV-001 to 003, FR-BKG-002, NFR-CON-001, NFR-CON-002 |
| **Booking** | Reservation flow, booking state machine, saga coordination, cancellation | FR-BKG-001 to 006, NFR-CON-001, BR-001 to BR-007 |
| **Payments** | Initiates charges, handles signed webhooks idempotently, refunds, behind a `PaymentProvider` interface | FR-PAY-001 to 006, NFR-SEC-005, NFR-CON-003 |
| **Notifications** | Reacts to booking events, enqueues emails, behind a `Mailer` interface (see section 5) | FR-TKT-002, FR-TKT-003, NFR-AVL-001 |
| **Reports** | Read-only sales queries: per event, daily revenue, CSV export | FR-RPT-001 to 003 |
| **Observability** | Structured logs with correlation IDs, metrics, `/health` and `/ready` | NFR-OBS-001 to 003 |
| **Middleware** | Auth guard, input validation, rate limit, idempotency handler, outbox writer | NFR-SEC-002, NFR-SEC-003, FR-BKG-003, FR-PAY-003 |
| **Workers** | Hold-expiry, email sending, report generation, outbox relay; same codebase, separate process | FR-INV-003, FR-TKT-002, NFR-AVL-002, NFR-SCL-002 |
| **PostgreSQL** | Source of truth for users, events, seats, bookings, payments, tickets; enforces uniqueness constraints | NFR-CON-002, NFR-CON-003, NFR-MNT-005 |
| **Redis** | Temporary seat holds (TTL), cache, rate-limit counters, backing store for the queue | NFR-CON-001, NFR-PERF-001, NFR-SEC-002 |
| **Job queue (BullMQ)** | Reliable async jobs with retries, backoff, and dead-letter handling | NFR-AVL-002 |
| **Payment provider** (external) | Processes charges and sends webhooks. Mocked in v1 | FR-PAY-002 |
| **Email service** (external) | Delivers emails. Sandbox in development | FR-TKT-002 |

---

## 3. Data ownership

| Data | Store | Why |
|---|---|---|
| Users, events, seats, bookings, payments, tickets | PostgreSQL | Durable, transactional, constraint-enforced |
| Seat holds (with TTL) | Redis, mirrored by booking row in PostgreSQL | Fast atomic holds; DB constraint is the backstop |
| Event listing cache | Redis | Cache-aside; safe to lose |
| Rate-limit counters | Redis | Short-lived, safe to lose |
| Idempotency keys and results | PostgreSQL | Must survive restarts to stay safe |
| Outbox events | PostgreSQL (same transaction as the change) | Guarantees no lost events |
| Queued jobs | Redis (BullMQ) | Retried; critical state is rebuilt from PostgreSQL if lost |

**Rule:** if Redis is lost, nothing oversells and nothing paid is lost. Only holds, caches, and counters are affected, and they can be rebuilt from PostgreSQL.

---

## 4. Synchronous vs asynchronous interactions

| From | To | Type | Notes |
|---|---|---|---|
| Client | Load balancer | Sync | HTTPS |
| Load balancer | API | Sync | Round robin |
| Booking | Inventory | Sync | Reserve seats |
| Inventory | Redis | Sync | Hold with TTL (atomic) |
| Booking, Events, Reports | PostgreSQL | Sync | Read and write |
| Events | Redis | Sync | Cache-aside |
| Payments | Payment provider | Sync | Charge request, with timeout and retry |
| Payment provider | Payments (via load balancer) | Async | Webhook, signed and idempotent |
| Booking | Notifications | Async | "Booking confirmed" event via outbox |
| Notifications | Job queue | Async | Enqueue email job |
| Workers | Email service | Async | Retries with backoff, then dead-letter queue |
| Workers | PostgreSQL | Sync | Expire holds, update state, publish outbox |

---

## 5. Notifications module

**Purpose:** tell customers what happened to their booking without ever slowing down or breaking the booking flow.

**Flow**

1. Booking commits a state change (for example `PAID` to `CONFIRMED`) and writes an event to the **outbox** in the same database transaction.
2. The outbox relay (a worker) publishes the event.
3. The Notifications module handles it, builds the message from a template, and enqueues an **email job**.
4. A worker picks up the job and sends it through the `Mailer` interface to the email service.
5. On failure the job retries with exponential backoff, then lands in the dead-letter queue and raises an alert.

**Events handled**

| Event | Message | Requirement |
|---|---|---|
| `BookingConfirmed` | Confirmation email with ticket codes | FR-TKT-002 |
| `BookingExpired` | Hold expired, seats released | FR-TKT-003 |
| `BookingCancelled` | Cancellation and refund notice | FR-TKT-003 |

**Design points**

- **Never in the request path.** A slow or failing email service must not fail a booking (NFR-AVL-001).
- **Idempotent sends.** Each job has a deterministic key (`bookingId + eventType`), so a retry or duplicate event never sends two emails.
- **`Mailer` interface.** Implementations: `SandboxMailer` (dev), `SmtpMailer` or a provider adapter (prod). Swappable without touching business code (Strategy pattern).
- **Patterns:** Observer (react to domain events), Strategy (mailer), Template Method (message building).

**Failure modes**

| Failure | Impact | Mitigation |
|---|---|---|
| Email service down | Emails delayed | Queue retries with backoff; booking unaffected |
| Worker crashes mid-send | Possible duplicate send | Idempotent job key; at-least-once delivery accepted |
| Event published twice | Duplicate trigger | Deduplicate by job key |
| Persistent failure | Email never sent | Dead-letter queue and alert; ticket still available via the API |

---

