# Cloudflare migration — all VPS-hosted apps off 57.130.80.158

**Date:** 2026-12-12 · **Status:** assessment only — nothing deployed, no DNS changed.
**Constraint:** VPS 57.130.80.158 is DOWN (SSH timeout). This inventory is from
local repos/docs only. `[INFERENCE]` marks conclusions not directly observed in source.
Cloudflare account auth/tooling (wrangler, tokens) is being checked by a parallel
worker; everything below assumes credentials *may* exist and lists the exact
commands/objects to create once confirmed. The queued VPSDeploy run
(48972601655) is a parallel thread and is not relied on here.

## Top-line verdicts

| App | Subdomain(s) | Verdict |
|---|---|---|
| AI AZIMARA (apex site) | `aiazimara.com`, `www`, `staging` | **CF-ready now** (static Pages + front Worker; contact form needs a D1 handler). Effort **S**. The only app that can fully leave the VPS while it is down. |
| RHESTRA | `rhestra.aiazimara.com` | **Needs refactor** before Workers/Pages: fs JSON store → D1, in-memory singleton/locks → Durable Object or D1 read-through, SSE feed replacement, MeshJS spike. Effort **L**. Until then: **Tunnel-only**. |
| TRACEWARDEN | `tracewarden.aiazimara.com` | **Tunnel-only today.** Python/FastAPI + Postgres + Redis + polling worker cannot run on Pages/Workers. Medium term: CF Containers lift-and-shift (spike) or web-on-CF + API-behind-Tunnel hybrid. Effort **L**. |
| Legacy `*.aiazimara.com` sites (kavryn, rilio, tribunal, orzaryn, warba-aegis, moriva, aegis-swarm, crucible, permitzero, shadowline, …) | see §4 | **Tunnel-only today.** No complete local source exists for these — only edge-config fragments. Recover source from the VPS when it returns, then classify (likely static template sites → Pages, **S each** `[INFERENCE]`). |

No app is "deploy the existing Docker image to Pages/Workers unchanged":
Pages/Workers do not run Docker images or arbitrary Node servers. The three
real options per app are **static export + Worker**, **OpenNext SSR on
Workers**, **CF Containers**, or **Tunnel to a live origin**.

## Shared current architecture (all apps)

```
browser ─HTTPS─▶ Cloudflare (proxied A → 57.130.80.158)
  ─▶ shared nginx edge (:443 SNI map / :80 Host map, /home/ubuntu/edge/nginx/edge.d/)
    ─▶ per-project Caddy edge (loopback port, Origin CA wildcard cert for *.aiazimara.com)
      ─▶ app container (loopback port only)
```

Every app obeying this pattern can be taken off the VPS **without code
changes** via a Cloudflare Tunnel (outbound `cloudflared` on any always-on
origin) — but a tunnel still needs the origin process running *somewhere*.
While the VPS is down, tunnel-only apps stay dark until either the VPS is
restored or the app is re-hosted on another origin (local source exists for
Rhestra/Tracewarden/aia; their **data** mostly does not — see per-app notes).

---

## 1. Inventory — apps with complete local source

### 1.1 AI AZIMARA apex — `C:/Users/HP/tmp/aia` → `aiazimara.com`, `www`, `staging`

| Field | Value |
|---|---|
| Stack | Next.js **16.4.5**, React 19.3, Tailwind 4, TypeScript. `output: "standalone"`, `trailingSlash: true` |
| Rendering | **Fully static pages** (config comment states this verbatim; Cache Components deliberately disabled). 14 `page.tsx`, prerendered HTML |
| Start (VPS) | Docker `node:22-alpine`, `node server.js` (Next standalone) on :4173; compose blue/green pair `ai-azimara-blue` (:4173) / `ai-azimara-green` (:4174) sharing `./data` volume. Edge Caddy → :4173 |
| Build | `npm ci && npm run build` (`next build`) |
| Dynamic routes (6 × `route.ts`) | `/api/contact`, `/healthz`, `/mcp` (runtime nodejs, force-dynamic), `/markdown/[...path]`, `/.well-known/api-catalog`, `/.well-known/mcp/server-card.json` |
| State | Contact inquiries: SQLite via `node:sqlite` at `data/inquiries.db` + append-only `data/inquiries.jsonl` backup (`lib/inquiries-db.mjs`, dir 0700 / files 0600). Legacy root `server.mjs` (pre-Next static server) has an in-memory rate `Map` — **not** used by the Dockerfile |
| Env (names only, `.env.example`) | `PORT`, `NODE_ENV`, `SITE_URL`, `RESEND_API_KEY`, `RESEND_FROM`, `CONTACT_TO`, `ADMIN_TOKEN`, `PUBLIC_EMAIL`, `PUBLIC_PHONE`, `PUBLIC_LOCATION`, `PUBLIC_LEGAL_ENTITY`, `TRUST_PROXY`, `GOOGLE_SITE_VERIFICATION`, `YANDEX_VERIFICATION`, `BING_SITE_VERIFICATION`, `NAVER_SITE_VERIFICATION`, `FACEBOOK_DOMAIN_VERIFICATION` (code comment also reserves future `TURSO_DATABASE_URL`/`TURSO_AUTH_TOKEN`) |
| WS/long-running | None. `/mcp` is request/response JSON-RPC over static data |
| DNS (Terraform in repo: `deploy/cloudflare/terraform/main.tf`; `docs/VPS_DEPLOY.md`) | `A aiazimara.com → <origin_ip>` proxied (zone id in docs), `CNAME www → aiazimara.com` proxied + www→apex 301 Redirect Rule, `A staging → <origin_ip>` proxied. Apex email/auth records exist separately: Resend SPF/DKIM TXT, DMARC TXT, `_index._agents`/`_mcp._agents` SVCB+TXT (DNS-only) — **must not be touched by the web cutover** |
| IaC note | All A records use the single TF var `origin_ip`; per-record different targets (Pages CNAME vs A) need TF changes at cutover |

### 1.2 RHESTRA — `C:/RHESTRA/rhestra` → `rhestra.aiazimara.com`

| Field | Value |
|---|---|
| Stack | Next.js **^15.5.0**, React 19.1, MeshSDK **@meshsdk/core 2.0.1**, three.js/r3f, framer-motion, zod 4. Deps also declare `pg` + `ioredis` (lazy/fail-soft only, see below) |
| Rendering | SSR app router: 22 `page.tsx` in `(auth)`/`(console)`/`(site)` groups + `manifest.ts`/`robots.ts`/`sitemap.ts`; **23 API `route.ts`, all `force-dynamic`** (auth, billing, chain ×4, commitments ×3, evidence, governance, health, intelligence, openapi, pools, protocol, session, **stream (SSE)**, wallet, waterfall, webhooks ×2). No server actions (`"use server"`: 0). No `output` mode set — plain `next build` + `next start` |
| Start (VPS) | Container `rhestra-app-1` (project `rhestra`), `node:22-alpine`, `npx next start -H 0.0.0.0 -p 3000`, published `127.0.0.1:3103` only; edge Caddy host-network :8099/:8499. Per `docs/DOMAIN-DEPLOYMENT.md` (deployed 2026-12-11) the app currently runs from a **bind-mounted build on `/mnt/data`** (root FS was ~99% full), canonical `infrastructure/rhestra/Dockerfile` exists for later. Deployed ~via manual tar/scp + in-container `npm ci && npm run build` — **no `.github/workflows` exists in the local repo** (self-hosted-runner deploy mentioned in tasking is not evidenced locally; open item, see §7) |
| Build | `npm ci --no-audit --no-fund && npm run build`; test `vitest run` |
| State (authoritative) | **fs JSON:** `.data/rhestra-state.json` (`src/server/store.ts`: in-memory `SeedState` singleton + coalesced atomic rename writes + corrupt-file backup; local copy 45 KB) and `.data/accounts.json` (`src/server/accounts.ts`, same pattern, mode 0600). Bind-mounted `./data:/app/.data` on the VPS — **the VPS copy is the live one; the local copy may be stale** |
| State (optional, unwired by default) | Postgres **write-only projection** (`sql/projections.sql`: `state_snapshots(id, version, payload)`, `commitments_projection`) when `DATABASE_URL` set; Redis lock/rate-limit adapters (`RHESTRA_LOCK_BACKEND=redis`, `RHESTRA_RATELIMIT_BACKEND=redis`) — async paths only, sync callers stay in-process by design (`MIGRATION-POSTGRES-REDIS.md`). Local `docker-compose.yml` at repo root defines pg:16/redis:7 for this, loopback only |
| In-memory singletons | Store state + `ChainSim`, Koios tip cache (20 s), protocol lock, sliding-window rate limiter `Map`s, SSE tick loop — all assume **one long-lived process** |
| Env (names only) | VPS `.env` (per DOMAIN-DEPLOYMENT doc): `SESSION_SECRET`, `RHESTRA_CHAIN_MODE=preprod`, `NEXT_PUBLIC_SITE_URL`, `NODE_ENV`. Code additionally reads: `PAYSTACK_SECRET_KEY`, `RHESTRA_WEBHOOK_SECRET`, `KOIOS_PREPROD_KEY`, `KOIOS_PREPROD_URL`, `BF_PREPROD_KEY`, `RHESTRA_CONTACT_EMAIL`, `RHESTRA_DATA_DIR`, `RHESTRA_DEMO_SESSIONS`, `RHESTRA_DEMO_SESSIONS_ALLOW_PROD`, `DATABASE_URL`, `REDIS_URL`, `RHESTRA_LOCK_BACKEND`, `RHESTRA_RATELIMIT_BACKEND` |
| Sessions | Signed cookie `rhestra_session`, HMAC-SHA256 via `node:crypto` (`src/server/session.ts`), 8 h TTL, `cookies()`/`headers()` from `next/headers` |
| Middleware | `src/middleware.ts`: per-request CSP nonce, same-origin CSRF check, per-IP rate limit — imports `@/server/config` (Node env) + in-memory limiter |
| Chain server code | `@meshsdk/core` builders in `src/server/chain/{publish,lifecycle,commitment-data,operator-wallet}.ts`; `operator-wallet.ts` **reads a wallet/key file from fs**; `commitment-data.ts` uses `node:crypto` `createHash` + Mesh CBOR. Live chain mode is read-only Koios preprod; tx writes still simulated |
| WS/long-running | **SSE** `/api/stream` (`ReadableStream` + `setInterval` tick; Caddy `flush_interval -1`, unbounded timeouts). No WebSockets |

### 1.3 TRACEWARDEN — `C:/TRACEWARDEN` (newer, ~20 h) ≡ `C:/Users/HP/tmp/tracewarden` (older, ~2 d) → `tracewarden.aiazimara.com`

> Two local copies **diverge** (e.g. web `next 15.5.29` in `C:/TRACEWARDEN` vs
> `15.1.6` in tmp). Canonicalize to `C:/TRACEWARDEN` before any build; the VPS
> copy at `/mnt/data/tracewarden` is a third snapshot (unavailable while down).

| Field | Value |
|---|---|
| Stack | Monorepo (bun workspaces). **Web:** Next.js 15.5.29, React 19, `output: "standalone"`, `transpilePackages` (workspace TS sources), custom webpack `extensionAlias`. **API:** Python ≥3.11 **FastAPI** + uvicorn + SQLAlchemy 2 + Alembic + psycopg (extra) + redis-py + PyJWT + cryptography + reportlab (`services/api/pyproject.toml`, uv) |
| Rendering | Web: 50 `page.tsx` ( `(public)` + `(workspace)/*` settings/research/remediation/overview/organization/network/investigate/developers… ), only **2 `route.ts`**, both `runtime="nodejs"`, `dynamic="force-dynamic"`: `/api/auth/session` and `/api/backend/[...path]` (authenticated proxy to the Python API; encrypted session cookie `API_SESSION_COOKIE`, 30 s upstream timeout, 10 MB body cap) |
| API surface | **~73 endpoints across 19 routers** (`services/api/tracewarden_api/routers/`): billing 20, organizations 6, traces 6, agents/benchmarks 5+5, webhooks/oidc/policies/findings/incidents/credentials 3 ea., audit/health/usage 2 ea., analytics/gamma/me/reports 1 ea. |
| Start (VPS, lean prod) | `infrastructure/deployment/host/docker-compose.prod.yml` at `/mnt/data/tracewarden`: `postgres:16-alpine` + `redis:7-alpine` (internal only), one-shot **migrate** (`alembic upgrade head`), **api** (:8000 → host), **web** (:3102 → host 3000), **webhook-worker** (poll loop, 1 s). Images `infrastructure/docker/{api,web}.Dockerfile`, built GHCR-tagged per `TRACEWARDEN_VERSION`. Full local stack (`infrastructure/docker/docker-compose.yml`) adds ClickHouse/MinIO/Prometheus/Grafana/Loki + miner/validator runtimes — **not** in lean prod |
| Build | Web: `bun run --filter @tracewarden/web build` (`next build`); API: `uv sync` + `alembic upgrade head`, served `uvicorn tracewarden_api.main:app --port 8000` |
| State | **Postgres** (system of record; SQLite only as zero-install local default), **Redis** (rate-limit backend), webhook deliveries in Postgres consumed by the worker loop. No fs-JSON store. Miner/validator wallet state (`TRACEWARDEN_WALLET_DIR`) excluded from lean prod |
| Env (names only, lean prod compose + `.env.example` files) | `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `TRACEWARDEN_ENVIRONMENT`, `TRACEWARDEN_DATABASE_URL`, `TRACEWARDEN_RATE_LIMIT_BACKEND`, `TRACEWARDEN_REDIS_URL`, `TRACEWARDEN_API_KEY`, `TRACEWARDEN_WEBHOOK_SECRET_ENCRYPTION_KEY`, `TRACEWARDEN_WEBHOOK_SIGNING_SECRET`, `TRACEWARDEN_CORS_ORIGINS`, `TRACEWARDEN_PAYSTACK_SECRET_KEY`, `TRACEWARDEN_PAYSTACK_PUBLIC_KEY`, `TRACEWARDEN_PAYSTACK_WEBHOOK_SECRET`, `DODO_WEBHOOK_SECRET`, `TRACEWARDEN_RESEND_API_KEY`, `TRACEWARDEN_EMAIL_FROM`, `TRACEWARDEN_OWNER_NOTIFY_EMAIL`, `TRACEWARDEN_PROVISION_TOKEN`, `TRACEWARDEN_VERSION`, `TRACEWARDEN_API_URL`, `TRACEWARDEN_WEB_SESSION_SECRET`, webhook-worker `TRACEWARDEN_WEBHOOK_DELIVERY_{MODE,POLL_SECONDS,LEASE_SECONDS,BATCH_SIZE}`. Full-stack extras (not lean prod): `CLICKHOUSE_PASSWORD`, `MINIO_ROOT_USER/PASSWORD`, `TRACEWARDEN_OIDC_*`, `TW_MINER_*_HOTKEY`, `TW_VALIDATOR_SECRETS`, `GRAFANA_ADMIN_PASSWORD` |
| WS/long-running | No WebSockets in web/API. Long-running piece is the **webhook-worker polling loop** (must run 24/7). Miner/validator runtimes (chain-facing, funded wallets) are deliberately out of lean prod |
| DNS | `A tracewarden.aiazimara.com → 57.130.80.158` proxied (per Rhestra DOMAIN-DEPLOYMENT doc: "existing convention for every other app subdomain… e.g. tracewarden"). Verify against live zone export |
| CI | `.github/workflows/{ci,codeql,release}.yml` — `ubuntu-latest` runners build/push GHCR images and SSH-deploy (`docker compose pull && up -d --no-build`) to the VPS host. No Cloudflare step exists |

---

## 2. VPS-fragment-only subdomains (no complete local source)

Evidence: shared-edge Caddy/nginx fragments and sitemap snapshots preserved in
`C:/Users/HP/tmp/aia/deploy/edge/`, `C:/Users/HP/tmp/*.caddyfile`, `*.sh`,
`C:/Users/HP/tmp/aia/.tmp-*` (~3–4 weeks old, **not live-verified**; several
conflicting port iterations exist for the same host). All are `*.aiazimara.com`
(plus `www.`) proxied-A to the same VPS pattern. Other zones on the same box
(`orzaryn.svalley.tech`, `crucible.svalley.tech`, `securevoiceai.me` — seen in
fragments) are **out of this zone's scope** but share the host; inventory them
from the Cloudflare account's zone list in step 0 of §6.

| Host | Evidence | Edge upstream (snapshot) | Local source? |
|---|---|---|---|
| `kavryn.aiazimara.com` | fix_subdomains.sh, sitemap snapshot `/mnt/data/kavryn` | 127.0.0.1:4173 (later 8448/8085/8089 iterations) | **No** |
| `rilio.aiazimara.com` (+ misspelled `rillio`) | fix_subdomains.sh | 127.0.0.1:3003 | **No** |
| `tribunal.aiazimara.com` | orz-host-vps.caddyfile, sitemap `/mnt/data/tribunal` | 127.0.0.1:3002 | **No** |
| `orzaryn.aiazimara.com` | orz-host-vps.caddyfile | 127.0.0.1:3010 | **No** (separate `svalley.tech` deployment also exists) |
| `warba-aegis.aiazimara.com` | orz-host-vps.caddyfile, sitemap | 127.0.0.1:3005 | **No** |
| `moriva.aiazimara.com` | ce.caddyfile fragments | — | **No** |
| `aegis-swarm.aiazimara.com` | tmp caddy fragments | — | **No** |
| `crucible.aiazimara.com` (+ `crucible.svalley.tech`) | ce.caddyfile (detailed edge history), tmp scripts | own per-project edge (see ce.caddyfile) | **Partial only**: `C:/Users/HP/tmp/crucible-hotfix` is an incomplete copy (no `apps/` content) — do not build from it |
| `permitzero.aiazimara.com`, `shadowline.aiazimara.com` | tmp caddy fragments | — | **No** |
| `securevoice-ai`, `voicebridge` (hostnames inferred from sitemap filenames) | `aia/.tmp-*sitemap.xml` snapshots of `/home/ubuntu/se*`, `/mnt/data/voicebridge` | — | **No** |

Pattern `[INFERENCE]`: sitemap/edge snapshots suggest these are mostly
Next.js-standalone marketing/product sites from the same template family as
the apex (the aia repo even carries an `SEO_TEMPLATE/`). If confirmed when
source is recovered from the VPS, each is an **S-effort** static-Pages port
like §5.1. Until then: **Tunnel-only, no code changes** — do not attempt
blind rebuilds (e.g. from `crucible-hotfix` or `C:/Users/HP/tmp/bt/`, which is
a partial `public/+src/` copy of some web app).

### Checked, no evidence of VPS hosting (excluded)

- `C:/PATCHLNE` — Next 16 web (:3100) + Fastify API (`@fastify/websocket`,
  Drizzle). Grep finds **zero** `aiazimara`/`57.130` references. Local-only
  until deployment evidence appears.
- `C:/THESis` — Next + Prisma/SQLite (`db/custom.db`), local Caddyfile is a
  `:81` port-proxy dev trick. No VPS references.
- `C:/Users/HP/tmp/paid-api` — standalone x402/Express experiment (:4021), no host refs.
- `C:/Users/HP/tmp/wstest` — older partial Tracewarden copy; `twvps/`, `tw-ref/`
  — stale Tracewarden infrastructure snapshots; `azimara-next-backup/`,
  `azimara-next-pre-edgecases/` — aia build artifacts, not source.

---

## 3. Feasibility per app

Worker-runtime ground rules used below: Workers/Pages functions run in
isolates — **no writable persistent filesystem** (`node:fs` writes do not
survive; at most read-only bundled assets), **no process-global state**
(in-memory `Map`/singleton coherence across requests/isolates is gone),
CPU-per-request limits apply, and `nodejs_compat` provides
`node:crypto`/`Buffer` etc. (verify each API in the spike). Durable Objects
give single-threaded stateful actors; D1 is SQLite at the edge; KV is
eventually consistent (wrong tool for counters/locks); R2 is object storage;
Hyperdrive fronts an external Postgres over TCP. **CF Containers** run real
Docker images (incl. Python) but compose stacks do not map 1:1 — there is no
private compose networking/service discovery to copy "api:8000" from, and
always-on/persistent-disk capabilities must be re-verified against current
Containers docs/limits at execution time. **OpenNext**
(`@opennextjs/cloudflare`) is the supported SSR path for Next on
Workers/Pages (`@cloudflare/next-on-pages` is legacy); middleware/server
actions/ISR support varies by Next version — spike before committing.

### 3.1 Rhestra — needs refactor (L)

**What breaks on Pages/OpenNext today, quantified:**

- **fs store (the blocker).** `store.ts` + `accounts.ts` assume a writable,
  single-process JSON file with synchronous load/mutate/coalesced-write
  semantics. On Workers there is no such file, and the sync `getState()`
  contract ripples into essentially all 23 API routes + seed/protocol
  modules. *Migration scope:* introduce an async store interface with
  implementations (a) current fs (local/dev), (b) **D1** — the existing
  Postgres projection schema (`state_snapshots(id, version, payload)`) ports
  almost verbatim to D1 and preserves today's "whole-state JSON + version"
  semantics; accounts become a small D1 table. A Durable Object wrapping the
  store is the alternative (single-writer actor, keeps callers closer to
  sync); pick **D1 read-through per request** for v1 (simpler, stateless),
  DO only for the SSE/limiter pieces below. Data migration: one-shot import
  of `rhestra-state.json` + `accounts.json` from the VPS `.data` (local
  copies exist but are dev snapshots — re-export when VPS returns).
- **`node:crypto` (11 files).** HMAC session signing/verify, Paystack webhook
  verification, hashes, idempotency, `randomUUID`. Under `nodejs_compat`
  most of `node:crypto` is available; where not, `crypto.subtle` equivalents
  exist but are **async** — session verify sits in middleware + sync helpers,
  so call sites must become `async` (routes already are; middleware must
  await). Mechanical, not architectural. `SESSION_SECRET` moves to a Worker
  secret (never `NEXT_PUBLIC_`); rotating it at cutover logs everyone out —
  decide deliberately.
- **In-memory rate limiter + lock.** Per-isolate `Map`s silently multiply
  limits by isolate count. Move counting to a **Durable Object** (exact,
  single-threaded) — KV would be eventually-consistent and wrong for this.
  The optional Redis adapters (dynamic `ioredis`) simply stay **disabled**
  on Workers (TCP Redis is not a Workers primitive); same for the Postgres
  projection writer → replaced by the D1 store itself.
- **SSE `/api/stream`.** Unbounded `setInterval` streams assume a process
  that lives forever. Workers *can* stream (`ReadableStream`) but isolate
  eviction/CPU billing make a permanent tick feed fragile. Replace with:
  Durable Object WebSocket/SSE fan-out, or short-poll from the existing
  client store against `/api/chain`-style endpoints (20 s cache already
  exists). Do not carry the Caddy `flush_interval -1` assumption over.
- **MeshJS server builders** (`publish`, `lifecycle`, `commitment-data`,
  `operator-wallet`). Mesh core is browser-capable pure JS (CBOR, hashing,
  signing via noble curves), so portability is *plausible but unproven*:
  blockers to spike — `operator-wallet.ts` reads a key file from fs (→ Worker
  secret; the signing key must never be client-exposed), any native/WASM
  transitive deps under workerd, and CPU cost of tx building. Koios reads are
  plain `fetch` (fine). **Gate the whole port on a miniflare smoke test**
  exercising commitment-data + a dry-run publish path before estimating
  further. Note live mode is read-only Koios anyway; writes remain simulated.
- **Middleware.** CSP-nonce + CSRF + limiter shape is OpenNext-compatible;
  the limiter backend swap and async session/config reads are the work.
  `next.config.ts` custom `headers()` is supported by OpenNext.
- **Client bundle** (three.js/r3f) is static assets — fine on Pages,
  watch total bundle size.

**Target:** Workers (OpenNext) + D1 (store/accounts) + DO (rate-limit/lock,
later SSE) + Worker secrets. **Today (pre-refactor): Tunnel-only** — put the
existing container behind `cloudflared` on a restored/alternate origin; a
Pages *static shell* with API disabled is acceptable only as a stop-gap
placeholder page, not as the app.

**Effort: L** (store async-ification touches every route; SSE redesign;
Mesh spike outcome unknown). Main risks: Mesh/workerd incompatibility
discovered late; concurrent-write semantics when moving single-file →
D1 row versioning; session-secret rotation fallout.

### 3.2 Tracewarden — tunnel-only today (L to move properly)

**What breaks:**

- **The API is Python.** FastAPI + SQLAlchemy 2 + Alembic + psycopg +
  redis-py + reportlab + cryptography (native wheels) **cannot run on
  Pages/Workers** — Workers Python (Pyodide) is experimental and none of
  this stack ports to it. There is no incremental path; it's replatform or
  keep-the-image.
- **State is serverful.** Postgres 16 (Alembic-managed) + Redis 7 are
  internal compose services; the **webhook-worker is an infinite 1 s poll
  loop** needing an always-on process. Neither fits request-scoped Workers.
- **Web tier is a thin shell over the API.** Its only dynamic routes are the
  nodejs-runtime session + backend proxy; 50 pages are workspace UI calling
  `/api/backend/*`. Putting web on OpenNext alone buys nothing unless the
  API is reachable from the Worker and the encrypted-cookie session
  (`api-session.ts`, `TRACEWARDEN_WEB_SESSION_SECRET`) is ported to
  WebCrypto/async. Custom webpack `extensionAlias` + `transpilePackages`
  also need an OpenNext build spike.
- **CF Containers fit the *images*** (api/web Dockerfiles are self-contained)
  but the lean stack is **5 cooperating processes** (pg, redis, migrate,
  api, webhook-worker). Containers has no compose-style private networking;
  service discovery (`api:8000` via `TRACEWARDEN_API_URL`), pg/redis
  persistence, and an always-on poller must each be re-proven. This is a
  spike, not a lift-and-shift guarantee.
- CORS default even hardcodes the VPS IP (`TRACEWARDEN_CORS_ORIGINS` default
  `http://57.130.80.158:3102` in compose) — must be set explicitly to the
  public origin at cutover wherever the stack lands.

**Target options, ranked:**
1. **Now: Tunnel.** Whole lean stack unchanged behind `cloudflared` on the
   restored VPS (or a replacement VM; images + compose already exist, data
   volume `postgres-data` must come from the VPS — there is **no local
   Postgres snapshot**, so a faithful restore needs the VPS volume or a
   logical dump taken once it's back).
2. **Medium: Containers spike** for api+web (pg/redis as attached containers
   or external managed PG via Hyperdrive + a Redis-compatible service);
   webhook-worker as an always-on Container instance. Proceed only if the
   spike proves networking + persistence + poller semantics.
3. **Hybrid:** web on OpenNext/Pages, API+pg+redis behind Tunnel/Containers
   — splits the current same-origin session proxy across origins; more
   moving parts than (2), do **last** if at all.
4. Full API rewrite (e.g. Hono/D1): months; not recommended.

**Effort: L** (dominated by the Containers/networking proof and data
migration, not by code changes — the lean stack needs almost none).

### 3.3 AI AZIMARA apex — CF-ready now (S)

**What breaks — little:**

- Pages are prerendered static HTML: a **static export to Pages** preserves
  them (keep `trailingSlash` URL shape). Two features need a small Worker:
  1. **Header-negotiated markdown rewrites** (`Accept: text/markdown` →
     `/markdown/[...path]` in `next.config.ts rewrites()`) — static
  Pages cannot negotiate on `Accept`; put a thin front Worker on the custom
  domain that serves the markdown representation for that Accept header and
  otherwise falls through to the Pages origin/assets. (Phase 1 may ship
  HTML-only and add this Worker second — decide by traffic need.)
  2. **Dynamic routes**: `/api/contact` (inquiries → **D1** table mirroring
     the SQLite schema in `lib/inquiries-db.mjs`; Resend send stays a
     `fetch`; `node:crypto` nonce/rate helpers → WebCrypto — small),
     `/mcp` (static-data JSON-RPC → plain Worker handler, no Next needed),
     `/healthz` (trivial), `/.well-known/*` (static JSON files on Pages).
- **Next 16 caveat:** pin down OpenNext support for 16.4.5 before choosing
  OpenNext SSR; the export+Worker hybrid above deliberately avoids needing
  it. If OpenNext is preferred later, it's a doorway change, not a rewrite.
- **Data:** VPS `data/inquiries.db` (+jsonl) is not in the local copy —
  inquiries start empty on D1; backfill by importing the VPS files when the
  box returns (schema is plain SQLite → D1 import is mechanical).
- `server.mjs` legacy server and blue/green compose are retired by this
  move; `staging` becomes a Pages preview deployment (or the same Worker
  with the already-scaffolded-but-disabled Access app in TF).

**Target:** Pages (static export) + one front Worker (markdown negotiation,
`/api/contact`→D1, `/mcp`, `/healthz`) + Worker secrets (`RESEND_API_KEY`,
`RESEND_FROM`, `CONTACT_TO`, `ADMIN_TOKEN`, verification metas are build-time
public env). **Effort: S.** Risks: Next 16 build/export quirks (Tailwind 4
plugin), markdown-negotiation edge cases, Resend domain records untouched
(SPF/DKIM/DMARC stay on the apex zone regardless).

### 3.4 Legacy subdomains — tunnel-only, then re-classify (S each `[INFERENCE]`)

No feasibility call is responsible until (a) the app source is recovered from
the VPS (`/mnt/data/<app>`, `/home/ubuntu/<app>`, `docker ps`, per-project
Caddyfiles/composes, `.env` *names* only) and (b) its state store is
identified. The tunnel preserves them meanwhile with zero risk. If they are
template static sites (expected), each follows §3.3 mechanically; any with
forms/APIs/DBs get the Rhestra-style treatment scoped to its actual surface.

---

## 4. DNS cutover plan

### 4.1 Current records (from docs/TF — **re-export the live zone in step 0; docs are snapshots**)

| Host | Current (documented) | Target after migration |
|---|---|---|
| `aiazimara.com` | A → 57.130.80.158, proxied | CNAME → `<apex-pages>.pages.dev` (apex CNAME is legal inside the CF zone) |
| `www.aiazimara.com` | CNAME → apex, proxied + Redirect Rule www→apex 301 | unchanged (rule is zone-level) or add as Pages custom domain and drop the rule — keep the rule, simpler |
| `staging.aiazimara.com` | A → 57.130.80.158, proxied | Pages preview/production deployment hostname (Access policy already scaffolded in TF, currently disabled) |
| `rhestra.aiazimara.com` | A → 57.130.80.158, proxied (record id in `docs/DOMAIN-DEPLOYMENT.md`) | Tunnel: CNAME → `<tunnel-id>.cfargotunnel.com` · Later: Worker custom domain |
| `tracewarden.aiazimara.com` | A → 57.130.80.158, proxied (verify) | Tunnel CNAME (now) · Containers hostname (if spike passes) |
| other `*.aiazimara.com` (§2) | presumably proxied A → VPS (verify every one) | Tunnel CNAMEs (batch), then per-app Pages CNAMEs as sources land |
| apex MX/TXT/SVCB/DMARC/SPF/DKIM | Resend + agent-discovery records, DNS-only | **never touched** |

### 4.2 TTL reality for proxied records

All web records above are **proxied**, and proxied records always carry
`TTL = Auto (1)` at Cloudflare — there is nothing to pre-lower, and no
resolver-cache wait: changing the record content/target is effective at the
CF edge within seconds–minutes. The classic "lower TTL 24 h ahead" playbook
applies only if a record were ever unproxied (don't unproxy these). What
*does* need lead time is proving the new target before the flip (below).
Keep the old target value in the change log for every record — because
rollback is equally instant, this is your safety net.

### 4.3 Per-app cutover procedure (repeat per host)

1. **Stage & prove the target off-DNS:** Pages deployment URL /
   `workers.dev` / tunnel preview hostname. Validate with a forced host:
   `curl -s --resolve <host>:443:<target-ip> https://<host>/…` (for Pages,
   use the `*.pages.dev` URL directly), then app health checks:
   rhestra `GET /api/health` (+`/api/chain`), tracewarden `/` + API `/health`
   via the web proxy, apex `/healthz` + contact-form round-trip on a test
   submission, legacy sites `/` (+ their health routes if any).
2. **Snapshot:** export the exact current record (type/content/proxied/TTL)
   to the change log. For Terraform-managed apex records, edit TF
   (`origin_ip` var no longer suffices once targets differ per record —
   split into per-record values or move records to `pages`/`tunnel`
   resources deliberately, don't hand-edit UI-only).
3. **Flip one host at a time** via API/UI: replace A→57.130.80.158 with the
   target CNAME (Pages/Tunnel) or Worker custom-domain binding. One host,
   one change, immediate verification — never batch-flip the zone.
4. **Verify publicly:** `curl -sI https://<host>/` (expect HTTP/2 200,
   `server: cloudflare`, a `cf-ray`), health endpoints above, one real
   browser load, `dig` from two public resolvers. Watch CF analytics/5xx
   for 15–30 min.
5. **Rollback (per host, anytime during soak):** restore the snapshotted
   record content verbatim (A → 57.130.80.158 proxied). Requires the VPS (or
   the tunnel origin) to still be serving — which is why origin retirement
   (§6 step 6) happens only after soak per app. If rollback lands while the
   VPS is still down, the fallback is the previous CF target
   (Pages/Tunnel), not the VPS.

### 4.4 Global sequence

0. **Freeze inventory:** with CF credentials (parallel worker): export the
   full `aiazimara.com` zone (all types) + zone list of the account (catches
   `svalley.tech`/`securevoiceai.me` stragglers); diff against §4.1.
   When the VPS returns: `docker ps`, `/mnt/data` + `/home/ubuntu` project
   list, edge `*.map` files, per-app `.env` **names**, data-dir listing —
   this closes every `[INFERENCE]` in §2/§3.4.
1. **Apex first** (works with VPS down): Pages static export + front Worker
   (contact→D1, `/mcp`, `/healthz`; markdown negotiation phase 1 or 2 per
   appetite). Cut `aiazimara.com`/`www`/`staging` one by one (§4.3).
2. **Tunnel scaffold:** create the tunnel + `cloudflared` on the restored
   VPS (or interim origin). Route `rhestra`, `tracewarden`, and all §2
   legacy hosts by CNAME, one at a time behind §4.3 validation. This
   retires the nginx-SNI + per-project-Caddy chain from the serving path
   (containers themselves unchanged).
3. **Rhestra refactor track:** D1 store + async sessions + DO limiter +
   SSE replacement, Mesh spike as the first gate; prove on a preview
   hostname (new DNS name under the zone, e.g. `rhestra-next.…` — adding a
   record is safe) before flipping `rhestra.`.
4. **Tracewarden Containers spike** (or confirm Tunnel as the permanent
   home): prove api↔pg/redis networking, persistence, always-on
   webhook-worker, image sizes/build times; preview hostname trial.
5. **Legacy batch:** recover sources (§2), classify, Pages-port the static
   ones (template from step 1), tunnel the rest permanently or until
   refactored.
6. **Decommission per app** after soak: remove its nginx map lines + Caddy
   container (Rhestra doc already documents this rollback-shaped teardown),
   stop reporting the VPS as origin in TF, final zone-export diff audit.
   Retire the VPS itself only when every host's data is verified in its new
   store (Rhestra `.data`, Tracewarden Postgres volume, apex inquiries).

## 5. Risks & open items

- **VPS-down data gap (biggest risk):** Rhestra live `.data`, Tracewarden
  Postgres volume, apex `inquiries.db`, and all §2 app sources/stores exist
  only on the VPS. Local copies are dev/stale snapshots. Nothing stateful
  should be cut over from local data alone — re-export when the box returns.
- **Two Tracewarden copies diverge** (`C:/TRACEWARDEN` vs tmp, plus the VPS
  copy). Canonicalize before any build/spike.
- **Rhestra deploy mechanism unclear locally:** no GitHub workflow in
  `C:/RHESTRA`; DOMAIN-DEPLOYMENT documents manual tar/scp rebuild. The
  self-hosted-runner + queued VPSDeploy run are parallel threads — confirm
  which is authoritative before wiring CF deploys (Wrangler/Pages Git
  integration will replace either).
- **MeshJS-on-workerd is unproven** (§3.1 gate). If it fails, Rhestra's
  chain *write* paths stay on a tunnel/container origin while reads/UI move
  to Workers — hybrid fallback exists, but decide from the spike, not hope.
- **CF Containers limits** (instance sizing, startup, inter-container
  networking, persistent volumes, always-on billing) must be re-verified
  against current docs at spike time; they decide Tracewarden's medium term.
- **Next 16 (apex) / OpenNext maturity:** export+Worker hybrid avoids the
  dependency for the apex; Rhestra stays on Next 15.5 which OpenNext
  supports — still spike middleware + `force-dynamic` routes first.
- **Session-secret rotation** at cutover invalidates live sessions
  (Rhestra + Tracewarden web). Acceptable if planned (announce re-login);
  never rotate by accident via env templating.
- **Email deliverability:** apex MX/TXT (Resend SPF/DKIM, DMARC) and the
  SVCB agent-discovery records are DNS-only and untouched by every step
  above — verify with a test send after the apex flip anyway.
- **Secrets handling:** all values move via Wrangler secret / CF dashboard /
  tunnel token file — never into git, TF state committed to repos, or this
  doc. This assessment records env-var *names* only.
- **Costs/quotas** (Pages requests, Worker invocations/CPU, D1/DO usage,
  Containers hours) were not estimated here — size them once targets are
  spiked, before committing the Tracewarden/Rhestra end-state.

## 6. What was NOT done

No deploys, no DNS edits, no wrangler/Pages/Tunnel objects created, no
VPS contact attempted, no code modified (this file is the only write).
Next actions belong to the execution phase: CF auth confirmation → step 0
zone export → apex Pages build (can start immediately, VPS-independent).
