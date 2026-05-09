# Low-Level Design — Ride-Hailing Platform

## 1. Ride State Machine

```
              ┌──────────┐
              │requested │
              └────┬─────┘
                   │ assigning (matcher triggered)
                   ▼
              ┌──────────┐
              │assigning │──────────────► failed (no drivers)
              └────┬─────┘
                   │ assigned (driver accepted)
                   ▼
              ┌──────────┐
              │ assigned │
              └────┬─────┘
                   │ started (driver clicks Start)
                   ▼
              ┌──────────┐
              │ started  │
              └────┬─────┘
                   │ ended (driver clicks End)
                   ▼
              ┌──────────┐
              │  ended   │
              └──────────┘

All non-terminal states → cancelled (rider or driver)
Optimistic lock: version column on rides
```

Code: `src/lib/state-machine.ts` — table-driven, throws on invalid transition.

---

## 2. Sequence Diagrams

### 2.1 Ride Request → Match → Accept

```
Rider          API           Redis        Postgres     Driver
  │                │                │              │       │
  ├─POST /rides────►               │              │       │
  │                ├─SET NX (idem)─►              │       │
  │                ├─GEOSEARCH──────►              │       │
  │                │◄───candidates──┤              │       │
  │                ├─HMGET (filter)─►              │       │
  │                ├─INSERT ride────────────────────►      │
  │                ├─INSERT offer───────────────────►      │
  │                ├─emit offer.new─────────────────────────►
  │◄─201 {rideId}──┤               │              │       │
  │                │                │              │       │
  │                │◄──POST /accept─────────────────────────
  │                ├─eval claim.lua─►              │       │
  │                │◄──1 (claimed)──┤              │       │
  │                ├─BEGIN TXN──────────────────────►      │
  │                ├─UPDATE offer (accepted)───────►       │
  │                ├─UPDATE ride (assigned)────────►       │
  │                ├─COMMIT─────────────────────────►      │
  │                ├─emit ride.assigned──────────────────────►
  │◄─ride.assigned─────────────────────────────────►       │
```

### 2.2 Trip End → Outbox → Payment → Retry

```
Driver    API        Postgres     OutboxWorker   MockPSP
   │        │                │              │          │
   ├─POST /end──────►         │              │          │
   │        ├─BEGIN TXN───────►              │          │
   │        ├─UPDATE trip (ended)────────────►          │
   │        ├─UPDATE ride (ended)────────────►          │
   │        ├─INSERT outbox ─────────────────►          │
   │        ├─COMMIT──────────►              │          │
   │◄─200 {fare}───┤          │              │          │
   │        │       │         │              │          │
   │        │       │ (1s tick)              │          │
   │        │       │         ├─SELECT FOR UPDATE SKIP LOCKED
   │        │       │         ├─POST /charge───────────►
   │        │       │         │              ◄─{failed}─┤
   │        │       │         ├─backoff 2s   │          │
   │        │       │ (retry) ├─POST /charge───────────►
   │        │       │         │              ◄─{success}┤
   │        │       │         ├─UPDATE payment (succeeded)
   │        │       │         ├─UPDATE outbox (dispatched)
   │        │       │         ├─emit payment.succeeded   │
```

### 2.3 Refresh Token Rotation + Reuse Detection

```
Client        API           DB
   │              │              │
   ├─POST /refresh (token=A)─────►
   │              ├─SELECT WHERE hash(A) AND revoked_at IS NULL
   │              │◄─found, not revoked──────────────────────┤
   │              ├─UPDATE token_A SET revoked_at=now, replaced_by=B_id
   │              ├─INSERT token_B
   │◄─{accessToken, refreshToken=B}────────────────────────────
   │              │              │
   │ (later, reuse of A)         │
   ├─POST /refresh (token=A)─────►
   │              ├─SELECT WHERE hash(A)
   │              │◄─found, revoked_at IS SET────────────────┤
   │              ├─walk replaced_by chain: A→B→C revoke all │
   │◄─401 reuse detected──────────────────────────────────────
```

---

## 3. Schema — Indexes Rationale

| Index | Why |
|---|---|
| `users_email_uniq WHERE deleted_at IS NULL` | Partial unique: allows same email after soft-delete (future account recovery); avoids false conflicts |
| `drivers_tenant_region_status_idx (tenant_id, region_id, status)` | Composite for driver lookup by region + status; tenant first (highest cardinality filter) |
| `rides_tenant_idem_uniq (tenant_id, idempotency_key)` | Unique per tenant to prevent duplicate rides |
| `rides_open_idx (state) WHERE state IN ('requested','assigning')` | Partial: only index non-terminal rides; keeps index small as most rides are 'ended' |
| `rides_driver_active_idx (driver_id, state) WHERE state IN ('assigned','started')` | Driver's current ride lookup without table scan |
| `offers_one_accept_per_ride (ride_id) WHERE status='accepted'` | **The load-bearing race resolver**: enforces single acceptance at DB level |
| `offers_expiry_idx (expires_at) WHERE status='pending'` | Offer-timeout worker scans this every second |
| `outbox_pending_idx (next_attempt_at) WHERE dispatched_at IS NULL` | Dispatcher picks oldest due rows; index on time with partial filter |
| `notifications_recipient_idx (tenant_id, recipient_type, recipient_id, read_at)` | Polymorphic recipient lookup; composite for inbox queries |

---

## 4. Idempotency Key — Redis Layout

```
idem:{tenantId}:{path}:{Idempotency-Key}      → sha256(method+path+body)  EX 86400
idem:{tenantId}:{path}:{Idempotency-Key}:resp → {status, body}            EX 86400
```

Middleware in `src/middleware/idempotency.ts`. Applied via `router.use(idempotency)` only on routes that create state.

---

## 5. Edge Cases Handled

| Edge Case | Handling |
|---|---|
| Stale GPS (>30s old) | Rejected at location ingest endpoint with 400 |
| GPS spoof (accuracy > 100m) | Rejected at validation |
| Driver in tunnel (no pings for minutes) | Redis key expires after 60s → HMGET returns null last_seen → filtered from GEOSEARCH |
| Driver goes offline after accepting | Status check in Lua claim; driver.status='on_trip' prevents second accept |
| Two drivers accept same offer | Lua claim (Redis) + partial unique index (DB) — double defense |
| Rider cancels mid-assignment | State machine allows `assigning→cancelled`; offer timeout worker checks ride state before re-matching |
| PSP partial failure (charged, not recorded) | Idempotency key `pay:{tripId}` on PSP; outbox retries with same key → PSP deduplicates |
| Network partition during accept | Optimistic lock `version` on ride row; stale-state retry hits lock and returns 409 |
| Outbox grows unbounded | `dispatched_at` set on success; future: partition by week + archive job |
| Two POST /trips/:id/end | Idempotency-Key on end; first processes, second replays cached response |

---

## 6. Module Responsibilities

| Module | File | Responsibility |
|---|---|---|
| auth | modules/auth/* | Register, login, token lifecycle |
| drivers | modules/drivers/routes.ts | Location ingest, status toggle |
| matching | modules/matching/match.ts | GEOSEARCH, Lua claim, accept, decline |
| rides | modules/rides/routes.ts | Create ride, idempotency, cancel, estimate |
| trips | modules/trips/routes.ts | Start/end trip, fare calculation |
| payments | modules/payments/outbox-worker.ts | Outbox dispatcher, mock PSP calls |
| notifications | modules/notifications/* | socket.io init, room management, emit helper |
| state-machine | lib/state-machine.ts | Transition table, guards |
| surge | lib/surge.ts | Surge calc, demand tracking, fare estimator |
| geo | lib/geo.ts | Haversine distance, geohash5 |
| jwt | lib/jwt.ts | Sign/verify access tokens |
| password | lib/password.ts | bcrypt hash/verify, refresh token hashing |
| offer-timeout | workers/offer-timeout.ts | 1s tick: expire offers, re-match |
| outbox-dispatcher | workers/outbox-dispatcher.ts | 1s tick: process outbox rows |
