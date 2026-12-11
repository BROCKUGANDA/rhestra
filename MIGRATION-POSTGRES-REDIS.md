# RHESTRA — Postgres / Redis Migration (Phase 1)

Status: **phase-1 implemented and unit-tested with fake clients. No live
Postgres/Redis verification yet** (Docker is absent on the dev host; the
`docker-compose.yml` services at the repo root provision both, loopback-only,
for when Docker is available). Nothing in this phase claims the system is
"migrated": the JSON state file is still the only authoritative store and
the only read path.

## Why (audit baseline)

`AUDIT-REPORT.md` §3/§7: single-process assumptions throughout — in-memory
protocol lock + rate limiter, JSON file store, `DATABASE_URL` reserved but
unread. Two app instances today would each keep their own lock, limiter,
idempotency map, and JSON file, so mutations could interleave and diverge.

## Phase-1 design

Defaults are unchanged (memory lock, memory limiter, JSON store).
Each backend below sits behind the existing module interface and is
selected only by an explicit env switch. Every adapter fails soft to the
memory/JSON default on connection errors: a throttled warning is logged
(at most once per failure key per 60 s, `src/server/failsoft.ts`) and the
request proceeds — backends never crash a request.

### Interfaces

| Interface | Location | Semantics |
| --- | --- | --- |
| `ProtocolLock` | `rhestra/src/server/lock.ts` | `acquire({ttlMs?, timeoutMs?})` → handle with random owner token; `release(token)` only succeeds for the owner. Memory impl: original FIFO queue (wait is unbounded unless `timeoutMs` given). Redis impl: `SET NX PX`, bounded polling, Lua compare-and-delete release (GET+DEL fallback). |
| `RateLimiterStore` | `rhestra/src/server/rate-limit.ts` | Async fixed-window `hit(key, limit, windowMs)`. Memory impl: in-process fixed windows. Redis impl: `INCR` + `PEXPIRE` on first hit, `PTTL` for `retryAfterSeconds`. |
| Projection writer | `rhestra/src/server/projection.ts` | `PgProjectionWriter.writeSnapshot(state, version)` upserts the `latest` snapshot row + one row per commitment. Never throws (`{ok:false, error}` on failure). |

Existing call sites are preserved: `withProtocolLock()` / `acquireLock()`
keep their signatures and now resolve through the selected backend;
legacy synchronous `rateLimit()` is byte-for-behavior unchanged (see the
honest limitation below).

### Env switches (safe defaults)

| Variable | Default | Effect |
| --- | --- | --- |
| `RHESTRA_LOCK_BACKEND` | `memory` | `redis` → `RedisProtocolLock` (needs `REDIS_URL`) |
| `RHESTRA_RATELIMIT_BACKEND` | `memory` | `redis` → `rateLimitAsync()` uses `RedisRateLimiterStore` (needs `REDIS_URL`) |
| `REDIS_URL` | unset | `redis://127.0.0.1:6379/0` locally (compose) |
| `DATABASE_URL` | unset | When set, the Postgres projection writer runs after each JSON persist |

Config lives in `rhestra/src/server/config.ts` (`lockBackend`,
`ratelimitBackend`, `redisUrl`, `databaseUrl`, `projectionEnabled`).
Unknown values fall back to `memory` — a typo can never half-enable Redis.

### Postgres projection (write-only)

- Schema: `rhestra/sql/projections.sql` — `state_snapshots(id, version,
  payload jsonb, updated_at)` and `commitments_projection(commitment_id,
  status, payload jsonb, updated_at)`. The writer also applies the same DDL
  idempotently on first use.
- Write path: `store.persistNow()` still writes the JSON file atomically
  first (authoritative), then calls `projectStateSnapshotFireAndForget`.
  Version is wall-clock ms; the upsert's `WHERE EXCLUDED.version >=
  state_snapshots.version` guard stops a stale/restarted writer from
  clobbering a newer snapshot.
- Driver: `pg` is a real dependency but imported lazily (dynamic import,
  pooled, cached); if it fails to load/connect, projection is skipped with
  a throttled warning and a 60 s connect cooldown. `ioredis` likewise
  (lazy, `enableOfflineQueue: false`, `maxRetriesPerRequest: 1`).
- **Reads stay on JSON.** Phase-1 makes no read-through claim.

### Honest limitations of phase 1

1. **Sync rate-limit callers stay in-process.** Existing routes/middleware
   call synchronous `rateLimit()`; it cannot await Redis, so with
   `RHESTRA_RATELIMIT_BACKEND=redis` those callers still count locally (a
   throttled warning states this). The async store + `rateLimitAsync()`
   are ready for routes to adopt; that adoption is a later step, not done
   here. Fixed-window (async/Redis) also differs from the legacy sliding
   window at window boundaries.
2. **Lock fail-soft trades exclusion for availability.** If Redis errors
   mid-flight, acquires fall back to the in-process memory lock: correct
   within one process, not across instances, for the duration of the
   outage. A healthy Redis is required for real cross-instance exclusion.
3. **Idempotency cache is still in-memory** (`idempotency.ts`). Cross-instance
   duplicate suppression needs a Redis claim/record store — next step.
4. **No live verification.** All adapter tests inject fake Redis/PG clients
   (deterministic fake clock). pg/ioredis wire behavior against real
   servers is unproven until Docker is available.

## Tests

`rhestra/tests/backends.test.ts` (17 tests): memory-lock FIFO + owner-token
release; Redis lock mutual exclusion across two instances sharing one fake
Redis, non-owner release via Lua and GET+DEL paths, TTL expiry of a crashed
holder, fail-soft to memory on Redis errors; memory + Redis fixed-window
counting/reset and Redis fail-soft; projection payload shape, upsert query
sequence, DDL-once, rejecting-client failure isolation, no-`DATABASE_URL`
skip; legacy sync/async limiter smoke checks.

## Remaining migration steps (in order)

1. **Live verification with Docker** (machine with Docker): `docker compose
   up`, apply `sql/projections.sql`, run two app instances with
   `RHESTRA_LOCK_BACKEND=redis RHESTRA_RATELIMIT_BACKEND=redis REDIS_URL=…
   DATABASE_URL=…`, then prove: lock exclusion across processes, shared
   rate-limit counts, projection rows track JSON persists, and behavior
   during a forced Redis/Postgres outage (fail-soft, no 500s).
2. **Adopt `rateLimitAsync()`** at the sync call sites (middleware + auth/
   session/webhook routes), then delete or retire the sync path warning.
3. **Redis-backed idempotency** (`SET NX` claim + recorded response with
   TTL), replacing the in-memory maps in `idempotency.ts`.
4. **Read-through projection**: serve reads from Postgres (or a
   JSON-primary/PG-replica read model) behind a switch, with a
   reconciliation job comparing PG snapshot hash vs JSON file hash and an
   explicit cutover decision; only then can JSON stop being authoritative.
5. **Multi-instance store**: the JSON file itself does not work for two
   writers on one host path; PG read-through (step 4) or a shared-volume
   lock file protocol must replace it before real multi-instance serving.
