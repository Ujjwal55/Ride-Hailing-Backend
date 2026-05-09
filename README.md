# Ride-Hailing Platform — Backend

Express + TypeScript modular monolith for a ride-hailing platform.

## Quick Start

```bash
# 1. Copy env
cp .env.example .env
# Set JWT_ACCESS_SECRET and JWT_REFRESH_SECRET to random 64-char strings

# 2. Start Postgres + Redis
docker compose up -d

# 3. Install deps
npm install

# 4. Run migrations
npm run migrate

# 5. Seed demo data
npm run seed
# Creates: rider@demo.com, admin@demo.com, driver1–driver20@demo.com (all pass: pass1234)

# 6. Start dev server
npm run dev
# API running at http://localhost:4000
```

## Key Endpoints

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | /v1/auth/register | — | Role: rider or driver |
| POST | /v1/auth/login | — | Returns access+refresh tokens |
| POST | /v1/auth/refresh | — | Rotates refresh token |
| POST | /v1/auth/logout | Bearer | Revokes refresh token |
| GET | /v1/auth/me | Bearer | Current user |
| POST | /v1/drivers/:id/location | driver | Real-time location update |
| PATCH | /v1/drivers/:id/status | driver | Toggle online/offline |
| POST | /v1/rides/estimate | rider | Fare estimate without creating ride |
| POST | /v1/rides | rider | Create ride (Idempotency-Key required) |
| GET | /v1/rides/:id | any | Get ride |
| POST | /v1/rides/:id/cancel | any | Cancel ride |
| POST | /v1/rides/drivers/:id/accept | driver | Accept ride offer |
| POST | /v1/rides/drivers/:id/decline | driver | Decline offer |
| POST | /v1/trips/:rideId/start | driver | Start trip |
| POST | /v1/trips/:id/end | driver | End trip + fare + payment queued |
| GET | /v1/me/rides | rider | Ride history |

## Socket.io Events

Connect: `io('http://localhost:4000', { auth: { token: '<access_token>' } })`

Join a ride room: `socket.emit('join:ride', { rideId })`

| Event | Room | Payload |
|---|---|---|
| offer.new | driver:{id} | {offerId, rideId, pickupLat, pickupLng, ...} |
| offer.expired | driver:{id} | {offerId, rideId} |
| ride.assigned | ride:{id} | {rideId, driverId, driver} |
| ride.started | ride:{id} | {rideId, tripId, startedAt} |
| driver.location | ride:{id} | {driverId, lat, lng, ts} |
| ride.ended | ride:{id} | {rideId, tripId, fare, distanceKm} |
| ride.cancelled | ride:{id} | {rideId} |
| admin.snapshot | admin | {availableDrivers, ts} |
| payment.succeeded | ride:{id} | {tripId, amount} |

## Demo Accounts (after seed)

| Role | Email | Password |
|---|---|---|
| Rider | rider@demo.com | pass1234 |
| Admin | admin@demo.com | pass1234 |
| Driver | driver1@demo.com … driver20@demo.com | pass1234 |

## Tests

```bash
npm test
# Requires Docker (Testcontainers will spin up PG + Redis)
```

## Load Test

```bash
npm run loadtest
```
