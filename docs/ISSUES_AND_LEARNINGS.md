# Issues Encountered & How They Were Solved

> Documents bugs we hit during this build, how each was diagnosed, and how it was fixed. Also covers issues any engineer would likely hit building a system like this.

---

## Bugs We Hit and Fixed

### 1. Drivers never received ride offers — wrong Redis command API
**Symptom:** Rider requested a ride, ride stayed in `assigning` state forever. Driver never saw an offer modal.

**Root cause:** The matching service used `(redis as any).call('GEOSEARCH', ...)` to find nearby drivers. `call` is `Function.prototype.call` in JavaScript — not a Redis command. It was calling the wrong function entirely, silently returning `undefined`. The GEO search produced zero results every time, so no offers were ever sent.

**Fix:** Replaced with `redis.georadius(key, lng, lat, radius, 'km', 'ASC', 'COUNT', 20)` — ioredis's native typed method for the `GEORADIUS` Redis command.

**Lesson:** When using a library like ioredis, always use the documented method (e.g., `redis.georadius`) instead of low-level `call`/`eval` overloads unless you've verified the API. Silent wrong-type failures are hard to spot.

---

### 2. Drivers not findable even after going online — GEO index not seeded on status change
**Symptom:** Driver clicked "Go Online", but ride requests still found no nearby drivers for the first ~1–2 seconds. Occasionally the entire ride failed if a request was made immediately after the driver went online.

**Root cause:** `PATCH /v1/drivers/:id/status` updated the DB and the Redis hash `status` field, but did NOT add the driver to the `geo:{tenant}:{region}` sorted set. Drivers only entered the GEO index when their first location ping arrived (1 second into the simulator). Any ride request fired in that gap found an empty GEO set.

**Fix:** On `status → available`, the backend now immediately runs `GEOADD` with the driver's last known lat/lng from the DB, and sets `last_seen = now` in the hash. Drivers are matchable the instant they go online.

**Lesson:** Redis GEO state and Redis hash state are separate. Setting a field in a hash (`HSET`) does not add the key to a GEO set. Both must be updated explicitly. Don't assume one write covers all the indices you query.

---

### 3. Two drivers accepting the same ride — race condition in offer acceptance
**Symptom (potential):** Two drivers see the same offer and both click Accept within milliseconds of each other. Without protection, both could have been assigned the same ride simultaneously.

**Root cause:** A check-then-act pattern (read status → if available → write accepted) has a race window between the read and the write.

**Fix (two-layer defense):**
1. **Redis Lua script** (`claim.lua`): atomically reads `driver:{id}.status` and writes `on_trip` in a single server-side script. No gap between read and write.
2. **Partial unique DB index** (`offers_one_accept_per_ride WHERE status = 'accepted'`): even if two requests somehow both pass the Lua claim, the Postgres constraint ensures only one `UPDATE offers SET status='accepted'` succeeds. The second gets a unique constraint violation → 409.

**Lesson:** For any "first one wins" pattern under concurrency, you need atomic primitives. Application-level locks are not enough. Layer your defenses: fast atomic check in Redis, durable constraint in the DB.

---

### 4. Fare displayed as `[object Object]` / `.toFixed is not a function`
**Symptom:** Driver's offer modal crashed with `TypeError: fareEstimate.toFixed is not a function`. Rider's fare display showed garbled text.

**Root cause:** PostgreSQL `NUMERIC(10,2)` columns are returned as **strings** by the `pg` Node.js driver (to avoid IEEE 754 float precision loss). Sequelize passes them through as-is. The frontend received `"64.37"` (string) and tried to call `.toFixed(0)` on it — a method that only exists on `Number`.

**Fix:** Wrap all fare/multiplier values from API responses in `Number()` before displaying: `Number(res.fareEstimate).toFixed(0)`. Applied in OfferModal, rider page, and driver page.

**Lesson:** PostgreSQL `NUMERIC`/`DECIMAL` → Node.js is always a string. Never assume numeric DB columns come back as JS numbers. Either cast at the Sequelize model layer (`get() { return parseFloat(this.getDataValue(...)) }`) or cast at the point of use. A TypeScript type annotation of `number` doesn't protect you — it's a lie the compiler believes.

---

### 5. Nested `dynamic()` import broke Mapbox map with `ChunkLoadError: _next/undefined`
**Symptom:** After login, the rider/driver page crashed with `ChunkLoadError: Loading chunk ... failed (error: http://localhost:3000/_next/undefined)`.

**Root cause:** `Map.tsx` itself used `dynamic(() => import('react-map-gl').then(m => m.Map), { ssr: false })` internally. The pages also wrapped `Map.tsx` in `dynamic(() => import('@/components/Map'), { ssr: false })`. Webpack couldn't resolve the chunk path from the doubly-nested dynamic import, producing `undefined` as the chunk URL.

**Fix:** Removed the internal `dynamic` from `Map.tsx`. Since the entire component is already imported dynamically with `ssr: false` by the pages, direct `import { Map } from 'react-map-gl'` inside it is safe and works correctly.

**Lesson:** Don't stack `dynamic()` wrappers. The SSR exclusion applies to the entire module tree of a dynamically imported component. Adding it inside the component too creates circular/nested chunking that Next.js can't resolve.

---

### 6. Login state lost on page refresh
**Symptom:** Refreshing the browser sent the user back to `/login` even though they had just logged in.

**Root cause:** Zustand stores state in JavaScript memory. A page refresh reinitializes the JS runtime — all in-memory state is gone. The `user` and `accessToken` fields became `null`, so the auth guard redirected to login.

**Fix:** Added Zustand's `persist` middleware with `localStorage` as storage, persisting only `user` and `accessToken` (not ephemeral UI state like current ride or driver location). On page load, Zustand hydrates from localStorage before React renders.

**Lesson:** Any SPA that uses in-memory state for auth will lose it on refresh. Either use `persist`, httpOnly cookies (more secure, requires backend support), or a proper session layer. For a demo, `localStorage` + Zustand persist is the fastest fix.

---

### 7. Driver's `configureApi` not wired — location pings returned 401
**Symptom:** After login + navigate to driver page, the browser console showed `401 Unauthorized` on every location ping, so the driver was invisible to the matching system.

**Root cause:** `configureApi` (which gives the API client a function to retrieve the current access token) was only called inside the login page's submit handler. After `router.push('/driver')`, the driver page mounted fresh — `configureApi` was never called from there, so `getToken()` returned `null` and no `Authorization` header was sent.

**Fix:** Both the driver and rider pages now call `configureApi(() => accessToken, ...)` inside their `useEffect` on mount, using the `accessToken` from the Zustand store. This re-wires the API client even if the user arrived at the page without going through the login flow (hot-reload, direct URL, page refresh with persisted state).

**Lesson:** Module-level mutable state (like a stored token function) doesn't survive page navigation or hot-reload in Next.js App Router. Each page should be self-sufficient in setting up the API context it depends on.

---

### 8. Seeded driver tiers caused silent mismatch — driver1 was `premium`, default ride was `economy`
**Symptom:** User logged in as `driver1@demo.com` and clicked Go Online, rider requested a ride — no offer appeared. No error, just silence.

**Root cause:** The seeder cycled tiers: `['economy','premium','xl'][i % 3]`. With 1-indexed driver IDs, `driver1` mapped to index `1%3=1` → `premium`. The ride creation defaulted to `economy`. The matcher filtered out premium drivers for economy rides, so driver1 was always skipped. The offer was either sent to driver3/driver6/... (economy) if they were online, or not sent at all.

**Fix:** Changed the seeder to assign `economy` to all 20 demo drivers so any seeded driver works for a default ride request.

**Lesson:** Demo data must be opinionated toward the happy path. If a user has to know internal seeding logic to test the basic flow, the seed is wrong. Primary demo accounts should work out of the box.

---

## Issues Any Engineer Would Face Building This System

### A. Distributed state between Redis and Postgres
Both stores need to stay consistent (driver's DB status, Redis hash status, Redis GEO membership). Any write that updates one but not the other creates a silent inconsistency. Engineers routinely forget to update all three. Mitigation: encapsulate all driver state transitions in a single service function that updates all stores atomically or in a defined order with rollback.

### B. JWT refresh token security
Storing refresh tokens in `localStorage` is vulnerable to XSS — any injected script can steal them. The correct approach is `httpOnly` cookies (JS can't read them). This requires the backend to set `Set-Cookie` headers and the frontend to use `credentials: 'include'` on fetch. Many engineers skip this for demos but forget to fix it for production.

### C. Socket.io room membership after reconnect
When a socket disconnects and reconnects (network blip, mobile backgrounding), it loses all room memberships. Events emitted during the disconnect are lost. Engineers must handle `socket.on('connect', ...)` to re-join rooms and potentially fetch missed events from REST. Missing this means a rider who briefly loses signal never sees their driver assigned.

### D. Sequelize NUMERIC → string coercion
As described in Bug 4. This is a well-known footgun that catches almost every engineer the first time. The `pg` driver intentionally returns strings for NUMERIC to avoid precision loss, but TypeScript's type system doesn't model this — the model declares `number` but receives `string`. Solution: use a custom getter in the Sequelize model or `parseFloat` consistently at API boundaries.

### E. Clock skew between client and server
The location ping validation uses `Math.abs(serverNow - clientTs) > 30000`. Mobile/browser clocks can be minutes off from server time, causing valid pings to be rejected. Mitigation: use server time as the canonical `last_seen` (fixed), or compare relative age against a wider tolerance, or use `Date` comparison after normalizing to UTC.

### F. Offer timeout vs. matching retry race
The offer-timeout worker runs every 1s and re-triggers `findAndOffer` when an offer expires. If a driver accepts an offer in the milliseconds between the timeout firing and the acceptance committing, you can end up with: offer marked `expired` by the worker + ride still `assigning` + driver still `on_trip` with no ride assigned. The partial unique index on `offers` prevents double-assignment, but the ride can get stuck. Needs explicit state reconciliation or a distributed lock around the timeout-retry flow.

### G. Postgres connection pool exhaustion under load
Each API pod opens a pool of connections. At 100+ pods × 20 connections each = 2000+ connections, which exceeds Postgres's default `max_connections = 100`. Without pgBouncer in front of Postgres, this causes connection refused errors under load. Engineers building for scale must add connection pooling infrastructure before running load tests.

### H. Idempotency key scope collisions
Idempotency keys are scoped to `tenant_id + path + key`. A bug where `tenantId` is `undefined` (from a bad JWT or missing middleware) would cause all requests from different tenants to share a keyspace, allowing one tenant's idempotency replay to affect another. Always assert that `tenantId` is non-null before constructing idempotency keys.

### I. Driver location history vs. live location
This implementation stores live driver location in Redis (fast) and only flushes to Postgres every 30s. If the Postgres flush fails silently (which it does — wrapped in `.catch(() => {})`) for 10 minutes, the DB shows a stale location. Reports, fare calculations, or dispute resolution that pull from Postgres would use wrong data. Engineers need either reliable flushing (with retry) or an append-only log (TimescaleDB) as the authoritative source.

### J. Fare computed from crow-fly distance
The fare calculation uses `haversineKm` (straight-line distance). Real-world fares should use road distance via a routing API (Google Maps Routes, OSRM, Valhalla). Haversine underestimates by 20–40% in cities. The trip duration is also estimated, not measured from actual GPS trace. Engineers often ship straight-line distance in v1 and forget to replace it.

---

## Critical Bugs Fixed in Production Testing

These two bugs were caught during live demo testing — after the system was already running. Both are subtle enough that they would not appear in unit tests and are the kind of thing interviewers specifically look for in senior candidates.

---

### Bug 9 — User logged out on every page refresh despite persistent login
**Severity:** High — breaks every user session on browser refresh  
**Discovered:** During demo walkthrough — refreshing the driver tab sent the user back to `/login` every time.

**Root cause (deep):**

Zustand's `persist` middleware rehydrates state from `localStorage` **asynchronously** — it schedules the read as a microtask after the component first renders. This means:

1. Next.js server renders the page (user is null in initial store state)
2. Client hydrates the component tree — React runs the component function
3. Component reads `useStore()` → gets `{ user: null }` (hydration not done yet)
4. Auth guard fires: `if (!user) router.replace('/login')` → redirect executes
5. ~10ms later: Zustand finishes reading localStorage, `user` is restored
6. Too late — the redirect has already fired

The trap: we had `persist` configured correctly, and the data WAS in localStorage. But the async gap between "component renders" and "store hydrates" was enough to trigger the redirect on every single refresh.

**Files affected:**
- `ride-hailing-frontend/lib/store.ts` — missing hydration signal
- `ride-hailing-frontend/app/page.tsx` — auth guard fired before hydration
- `ride-hailing-frontend/app/(driver)/driver/page.tsx` — same
- `ride-hailing-frontend/app/(rider)/rider/page.tsx` — same
- `ride-hailing-frontend/app/(admin)/admin/page.tsx` — same

**Fix:**

Added a `_hasHydrated: boolean` flag to the Zustand store (not persisted — it's a session flag), wired to Zustand's `onRehydrateStorage` callback which fires exactly once when localStorage reading is complete:

```ts
// lib/store.ts
onRehydrateStorage: () => (state) => {
  state?.setHasHydrated(true);  // fires after localStorage is read
},
```

Every protected page now renders a neutral loading state while `!_hasHydrated`, and only runs the auth check after hydration is confirmed:

```tsx
if (!_hasHydrated) {
  return <div>Loading...</div>; // safe neutral state — no redirect yet
}
// Now it's safe to check user
```

**Why this matters to interviewers:**

This is a class of bug called a **hydration race condition** — it exists at the boundary between synchronous rendering and asynchronous state loading. It affects any SPA that uses client-side persistence (localStorage, IndexedDB, cookies read in JS) for auth state. The fix requires understanding the lifecycle of the framework, not just the code. The same pattern appears in Redux Persist, Pinia (Vue), and MobX-State-Tree.

---

### Bug 10 — Driver sometimes did not receive offer notification
**Severity:** High — core feature fails non-deterministically, impossible to reproduce reliably  
**Discovered:** During demo — about 1 in 4 ride requests produced no offer modal on the driver side. No error in the console. No error in server logs.

**Root cause (three contributing factors, all required the same time):**

**Factor A — Emit-before-join race:**  
When a driver opens the app, `connectSocket(token)` is called. The browser sends a WebSocket handshake. The server accepts it, runs the `io.on('connection')` callback, and calls `socket.join('driver:{id}')`. This join is synchronous on the server side — but the TCP round trip for the handshake takes 20–200ms depending on network.

Meanwhile, the matching algorithm (triggered by a rider's ride request) ran `findAndOffer()`, found this driver as the top candidate, and called `emit('driver:{driverId}', 'offer.new', ...)`. If this emit fired before the socket had fully joined the `driver:{id}` room, the message was sent to a room with no members — silently dropped. No error, no log.

**Factor B — No reconnect recovery:**  
Socket.IO auto-reconnects on network blips (mobile switching WiFi/4G, laptop sleep/wake). On reconnect, the socket gets a new socket ID and the server's `connection` event fires again — re-joining the rooms. But any `offer.new` emitted during the reconnect window (the 1–5 seconds of disconnection + re-join) was permanently lost.

**Factor C — `socketRef.current` blocked listener re-registration:**  
The driver page used `const socketRef = useRef(false)` to prevent double-registering socket listeners. But `useRef` values persist across React re-renders and component remounts. If React re-mounted the driver page (hot-reload, navigating away and back), `socketRef.current` was already `true` from the previous mount — so the `socket.on('offer.new', ...)` line never ran again. The socket was connected, the room was joined, but no listener was registered on the client side. Offers arrived and were silently ignored.

**Files affected:**
- `ride-hailing-backend/src/modules/matching/match.ts` — no buffer before emit
- `ride-hailing-backend/src/modules/notifications/socket.ts` — no reconnect recovery
- `ride-hailing-backend/src/workers/offer-timeout.ts` — buffer not cleared on expiry
- `ride-hailing-frontend/lib/socket.ts` — stale singleton on reconnect
- `ride-hailing-frontend/app/(driver)/driver/page.tsx` — socketRef blocked re-registration

**Fix (three-part):**

**Part 1 — Pending offer buffer in Redis:**  
Before emitting the offer, write the payload to Redis with a TTL matching the offer expiry:
```ts
// match.ts — bufferOffer() called BEFORE emit()
await redis.setex(`pending_offer:${driverId}`, OFFER_TTL_SECONDS + 5, JSON.stringify(offerPayload));
emit(`driver:${driverId}`, 'offer.new', offerPayload);
```
On every driver socket connect (initial AND reconnect), the server checks Redis and re-emits directly to that socket:
```ts
// socket.ts — in io.on('connection')
const pending = await redis.get(`pending_offer:${user.sub}`);
if (pending) socket.emit('offer.new', JSON.parse(pending));
```
Buffer is cleared when the driver accepts, declines, or when the offer expires — so it's never re-delivered stale.

**Part 2 — Proper React listener lifecycle (no socketRef):**  
Removed `socketRef` entirely. Replaced with the correct React pattern — named handler functions registered in `useEffect`, cleaned up on unmount:
```tsx
useEffect(() => {
  const socket = connectSocket(accessToken);
  const handleOffer = (offer) => setPendingOffer(offer);
  socket.on('offer.new', handleOffer);
  return () => socket.off('offer.new', handleOffer); // clean removal on unmount
}, [user?.id, accessToken]);
```
This guarantees listeners are registered fresh on every mount and never accumulate stale duplicates.

**Part 3 — Socket singleton cleanup on disconnect:**  
Updated `lib/socket.ts` to null out the singleton on server-initiated or client-initiated disconnect. This forces `connectSocket()` to create a truly fresh socket (with the current token) on the next call, instead of reusing a disconnected socket object:
```ts
socket.on('disconnect', (reason) => {
  if (reason === 'io server disconnect' || reason === 'io client disconnect') {
    socket = null;
  }
});
```

**Why this matters to interviewers:**

This bug pattern — **non-deterministic failure in a real-time system** — is one of the hardest to diagnose in production because it's timing-dependent. It only appears under specific conditions (fast matching after connect, brief network disruption, React remount) and leaves no error trail. Solving it requires understanding three separate systems simultaneously: Redis pub/sub timing, WebSocket connection lifecycle, and React component lifecycle. The fix uses a classic pattern from distributed systems: **write-before-send with a durable buffer** — the same idea as the outbox pattern already in the payment system, applied to real-time notifications.

---

### Bug 11 — "Rendered more hooks than during the previous render"
**Severity:** Critical — crashed every page load with a React runtime error, making the app completely unusable  
**Discovered:** Immediately after deploying the Zustand hydration fix (Bug 9) — the fix introduced this new bug.

**Error message:**
```
Unhandled Runtime Error
Error: Rendered more hooks than during the previous render.
Source: app/(rider)/rider/page.tsx @ RiderPage — useEffect
```

**Root cause:**

When we added the Zustand hydration guard, we put the early return **before** the `useEffect` hook:

```tsx
// BROKEN — early return before hook
if (!_hasHydrated) {
  return <div>Loading...</div>;  // ← exits here on first render
}

useEffect(() => {          // ← React never reaches this on first render
  ...
}, [_hasHydrated, user?.id, accessToken]);
```

**React's rules of hooks** state that every hook must be called on every render, in the same order, unconditionally. On the first render `_hasHydrated` is `false`, so the component returned early — `useEffect` was never called (0 hooks). On the next render `_hasHydrated` became `true`, the early return was skipped, and `useEffect` ran (1 hook). React detected the count change — 0 → 1 — and threw.

This is one of React's most unforgiving rules because the framework uses the call order of hooks to track state across renders. Any change in count or order corrupts internal bookkeeping for the entire component tree.

**Files affected:**
- `ride-hailing-frontend/app/(rider)/rider/page.tsx` — `useEffect` placed after early return
- `ride-hailing-frontend/app/(driver)/driver/page.tsx` — same
- `ride-hailing-frontend/app/(admin)/admin/page.tsx` — same

**Fix:**

Invert the pattern — hooks always run first, guard logic moves inside the effect, early return moves to after all hooks:

```tsx
// CORRECT — hook runs unconditionally on every render
useEffect(() => {
  if (!_hasHydrated) return;  // ← guard lives inside the effect now
  if (!user || !accessToken) { router.replace('/login'); return; }

  const socket = connectSocket(accessToken);
  const handleOffer = (o: any) => setPendingOffer(o);
  socket.on('offer.new', handleOffer);
  return () => socket.off('offer.new', handleOffer);

}, [_hasHydrated, user?.id, accessToken]);  // _hasHydrated in deps triggers re-run when ready

// Early return comes AFTER all hooks — safe to do here
if (!_hasHydrated) return <div>Loading...</div>;
if (!user) return null;
```

The early return in JSX is fine — React has already processed all hooks by the time it evaluates the return value. Only `useState`/`useEffect`/`useRef`/`useCallback` etc. must not be skipped.

**Why this matters to interviewers:**

This is a direct consequence of React's **rules of hooks**, which exist because React uses call order — not variable names — to associate hook state with the correct call site across renders. If the count changes, the entire state mapping shifts and the app becomes corrupt. The rule is also famously unintuitive: it means you cannot put a hook inside an `if`, a loop, or after an early return — ever. Violating it in one component can corrupt sibling and parent component state too.

The deeper lesson: **a fix for one bug can introduce another**. The hydration guard (Bug 9) was correct in principle but violated a React invariant in its implementation. This is why code review and TypeScript's `eslint-plugin-react-hooks` exist — the linter would have caught this immediately with the `react-hooks/rules-of-hooks` rule. In production codebases, `eslint-plugin-react-hooks` is a non-negotiable install.
