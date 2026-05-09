# High-Level Design — Ride-Hailing Platform

## 1. Context

A multi-tenant, multi-region ride-hailing platform supporting real-time driver-rider matching, dynamic surge pricing, trip lifecycle management, and payments. This v1 implementation is a **modular Express monolith** with clear module boundaries that map 1:1 to future microservices.

**Scale targets (design for, not all achieved in v1):**
- 100k drivers online simultaneously
- 10k ride requests/min (~167/sec)
- 200k location updates/sec

---

## 2. Architecture (v1 — monolith)

```
┌─────────────────────────────────────────────────┐
│              Next.js Frontend                   │
│  Rider / Driver / Admin views + Mapbox          │
└──────────┬──────────────────────────────────────┘
           │ REST + WebSocket (socket.io)
           ▼
┌──────────────────────────────────────────────────────┐
│              Express Modular Monolith                │
│                                                      │
│  ┌──────┬──────────┬──────────┬────────┬──────────┐  │
│  │ Auth │ Drivers  │ Rides/   │ Trips  │ Payments │  │
│  │      │ (loc)    │ Matching │        │ (outbox) │  │
│  └──┬───┴────┬─────┴────┬─────┴────┬───┴────┬─────┘  │
│     │        │          │          │        │         │
│  ┌──▼──┐  ┌──▼──┐  ┌────▼────┐  ┌──▼──┐  ┌─▼────┐   │
│  │Redis│  │Redis│  │Postgres │  │Outbox│  │Mock  │   │
│  │JWT  │  │GEO  │  │         │  │Worker│  │PSP   │   │
│  │Cache│  │Claim│  │         │  │      │  │      │   │
│  └─────┘  └─────┘  └─────────┘  └──────┘  └──────┘   │
└──────────────────────────────────────────────────────┘
           │
           ▼
      New Relic APM
```

---

## 3. Data Flow — Ride Lifecycle

```
Rider POST /v1/rides
   → Idempotency check (Redis)
   → Compute surge (Redis cache, 30s TTL)
   → Insert ride (state: assigning) in Postgres txn
   → GEOSEARCH nearby drivers in Redis GEO
   → Filter by tier, last_seen, status
   → Insert offer row
   → Emit offer.new via socket.io → Driver

Driver POST /v1/rides/drivers/:id/accept
   → Run claim.lua (atomic Redis: available → on_trip)
   → If 0: return 409 driver_unavailable
   → Postgres txn:
       UPDATE offers SET status='accepted' (partial unique index prevents two)
       UPDATE rides SET state='assigned', driver_id=…
   → Emit ride.assigned via socket.io → Rider

Driver POST /v1/trips/:rideId/start
   → Create trips row (state: started)
   → UPDATE rides (state: started)
   → Emit ride.started

Driver POST /v1/trips/:id/end
   → Compute fare = (base + distKm*12 + durMin*2) * ride.surge_multiplier
   → Postgres txn: UPDATE trips, rides, INSERT outbox(payment.charge)
   → Emit ride.ended

Outbox dispatcher (1s tick)
   → SELECT … FOR UPDATE SKIP LOCKED on pending outbox rows
   → Call mock PSP with idempotency_key = pay:{tripId}
   → On success: UPDATE payment status='succeeded', outbox.dispatched_at
   → On fail: backoff 2^n*1s up to 5 attempts → mark failed
```

---

## 4. Matching — Race Condition Resolution

The two-driver-accept race is resolved at two levels:

1. **Redis Lua script** (`claim.lua`): atomic read-modify-write on `driver:{id}` hash. If status is 'available', sets to 'on_trip' and returns 1. If already 'on_trip', returns 0. This runs as a single Redis command — no gap between check and set.

2. **Partial unique index** (`offers_one_accept_per_ride`): `CREATE UNIQUE INDEX ON offers (ride_id) WHERE status = 'accepted'`. Even if two requests beat the Lua script timing, the DB constraint ensures only one acceptance is committed. The second writer gets a `SequelizeUniqueConstraintError → 409`.

---

## 5. Idempotency Design

```
Key:  idem:{tenant_id}:{path}:{Idempotency-Key header}
Hash: sha256(method + path + body)

Request 1 → SET NX → OK → process → cache response
Request 2 → SET NX → nil → compare hashes
  same hash → return cached response (replay)
  diff hash → 409 (key reuse)
Request 2 (in flight, no cache yet) → 425
```

TTL: 24h. Applies to: `POST /v1/rides`, `POST /v1/trips/:id/end`.

---

## 6. Surge Pricing

```
surge = clamp(1.0, demand_count / max(supply_count, 1), 3.0)
rounded to nearest 0.25
```

- `demand_count`: rides in `assigning`/`requested` state in the past 5 min, bucketed by geohash5 cell (~5km). Stored in Redis with 5-min TTL.
- `supply_count`: active (status='available', last_seen<30s) drivers in same cell.
- Cache: 30s per cell. Surge locked on ride row at creation — never recomputed at end (prevents bait-and-switch).

---

## 7. Authentication

- **Access token**: HS256 JWT, 15m TTL, claims {sub, tenantId, role, jti}
- **Refresh token**: 128-char hex, stored as **SHA-256 hash** in DB (never raw)
- **Rotation**: each `/auth/refresh` revokes old token (sets `revoked_at`), issues new, links via `replaced_by`
- **Reuse detection**: if presented token is already revoked, walk `replaced_by` chain forward revoking all → forces re-login. Indicates possible token theft.
- **Rate limiting**: 5 req/5min per IP+email on login/register (Redis token bucket)

---

## 8. Scaling Considerations (Future — not in v1)

### 8.1 Location Ingest at 200k/sec
Current: single Redis GEOADD per request. At 200k/sec on a single Redis node, this would saturate.

Future approach:
1. **Kafka/NATS-fronted ingest**: location updates → Kafka topic sharded by `driver_id`. Consumers per region batch-write to Redis GEO cluster. No TCP round-trip per ping.
2. **Sharded Redis cluster**: `geo:{tenant}:{region}` keys distributed across nodes by hash slot.
3. **Cold-storage**: Consumers periodically flush aggregated locations to TimescaleDB hypertable (append-only, time-series optimized) for analytics and replay.

### 8.2 Database Sharding
Current: single Postgres instance with indexes.

Future:
- Shard `rides`/`trips`/`offers` by `tenant_id` or `region_id` using **logical sharding** + a routing layer.
- DB FKs (`REFERENCES`) **cannot span shards** — loosen to ORM-only at that point: replace `REFERENCES users(id)` with Sequelize `belongsTo` using `constraints: false`. v1 keeps DB FKs for safety + clarity.
- Partition `rides` by month (declarative range partitioning): `PARTITION BY RANGE (created_at)`.
- Partition `outbox` by week with archive job.

### 8.3 Read Replicas
Sequelize supports read/write split via `replication: { read: [...], write: { host, port } }`. Route `SELECT` queries to replicas with 100-200ms lag tolerance.

### 8.4 Connection Pooling
pgBouncer in **transaction mode** in front of Postgres. Each API instance opens ≤5 connections to pgBouncer; pgBouncer multiplexes to a smaller real-connection pool. Critical for 1000+ API pods.

### 8.5 Multi-Region Active-Active
```
Client → Region-router (geohash of pickup → region tag)
          ├── Region AP-SOUTH-1 (Bangalore): Postgres primary + Redis cluster
          └── Region US-EAST-1 (NYC): Postgres primary + Redis cluster

Cross-region sync:
  - Driver registry (global view): async replication via change-data-capture (Debezium → Kafka → read model)
  - Ride state: region-local write, no cross-region on hot path
  - Conflict resolution: last-writer-wins on driver status (acceptable for offline→available)
  - Distributed tracing: W3C `traceparent` header propagation (New Relic already captures this)
```

### 8.6 Microservice Split
Current module → future service mapping:

| Module | Service | Comms |
|---|---|---|
| auth | gateway-svc | Auth header verification in gateway |
| drivers (location) | driver-svc | REST + Kafka events |
| rides/matching | trip-svc | REST (sync), Kafka for async offer |
| trips | trip-svc | REST |
| payments + outbox | payment-svc | Kafka (trip.ended → charge) |
| notifications | notification-svc | Socket.io + push providers |

Inter-service: REST for synchronous (gateway→trip-svc), Kafka for event-driven (trip.ended → payment.charge → notification.sent).

### 8.7 Schema-per-Tenant
Current: row-level multi-tenancy (`tenant_id` on every table, middleware-enforced).

For premium/regulatory tenants: Postgres schema-per-tenant (`SET search_path = tenant_{id}`). Provides stronger isolation, simplifies compliance, allows per-tenant schema migration.

### 8.8 Encrypted PII
Phone and email at rest via `pgcrypto` symmetric encryption. Application holds key; DB holds ciphertext. Required for GDPR/PDPA compliance at scale.

### 8.9 Polymorphic Tables (Future)
Pattern for tables that could serve multiple entity types:

```sql
CREATE TABLE ratings (
  id UUID PRIMARY KEY,
  rater_type TEXT CHECK (rater_type IN ('rider','driver')),
  rater_id UUID NOT NULL,
  target_type TEXT CHECK (target_type IN ('rider','driver','trip')),
  target_id UUID NOT NULL,
  score NUMERIC(2,1) NOT NULL CHECK (score BETWEEN 1 AND 5),
  comment TEXT,
  created_at TIMESTAMPTZ
);
CREATE INDEX ratings_target_idx ON ratings (target_type, target_id);
```

Same pattern applies to `audit_log(actor_type, actor_id, target_type, target_id, action)` and `documents(owner_type, owner_id, kind, url)`. Only `notifications` uses this in v1 (genuinely heterogeneous recipients from day 1).

### 8.10 Additive-Only Migrations
Production migration safety rule: **never destructive in one deploy**.
Pattern: add column → backfill with default → start writing new column → switch reads → remove old column (separate deploy). Prevents locking on large tables.

---

## 9. Razorpay Swap Path

Replace mock PSP with Razorpay in 3 steps:
1. Install `razorpay` SDK. Replace `mockCharge()` in `mock-psp.ts` with `razorpay.orders.create()` + capture.
2. Add `POST /v1/webhooks/razorpay`: verify HMAC-SHA256 signature (`razorpay-signature` header), then `UPDATE payments SET status='succeeded'`.
3. No changes to outbox dispatcher — same retry/idempotency logic applies.

---

## 10. Security Notes

| Concern | Mitigation |
|---|---|
| Auth | JWT with 15m access TTL, refresh rotation + reuse detection |
| Secrets | Passwords hashed with bcrypt cost=10; refresh tokens as SHA-256 hash |
| Input | Zod validation at every API boundary |
| Rate limiting | Redis token bucket on auth + driver location |
| Transport | HTTPS in production (via load balancer TLS termination) |
| Headers | helmet.js (HSTS, XSS-protection, CSRF headers) |
| CORS | Allowlist: `CORS_ORIGIN` env var |
| Money | `NUMERIC(10,2)` in DB; never JS float arithmetic |
| Idempotency | Prevents double-charges and duplicate rides |
| Tenant isolation | `tenant_id` enforced in all queries via middleware; cross-tenant data impossible |

---

## 11. Trade-offs Made for v1

| Decision | Why |
|---|---|
| Monolith over microservices | 1-day build window; module boundaries are clean for future split |
| Mock PSP | Exercises same retry/outbox code paths; Razorpay swap documented |
| Row-level multi-tenancy | Simpler than schema-per-tenant; fine for demo scale |
| Single region | Architecture supports multi-region; infra complexity not worth demo risk |
| DB-level FKs kept | Safety + clarity for single-shard deployment; loosened at sharding time |
