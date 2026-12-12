# AI Azimara Portfolio — Cloudflare Full-Stack Migration Inventory

Date: 2026-12-12. Scope: design/inventory only, no deploys. **Newest versions only** —
user direction: the apps "aren't static at all", domains already use Cloudflare,
do not rebuild from old/static copies.

## 1. VPS status: DOWN (UNKNOWN for all VPS-sourced items)

SSH `ubuntu@57.130.80.158`, key `~/.ssh/crucible-vps`, `BatchMode=yes ConnectTimeout=15`:

| Probe | Time (+03:00) | Result |
|---|---|---|
| 1 | 2026-12-12T17:04:24 | `Connection timed out`, exit 255 |
| 2 | 2026-12-12T17:04:44 | `Connection timed out`, exit 255 |

Per assignment, after 2 failed probes this is a **local-half inventory**: every
VPS-only fact (running container/port, VPS source dir, live `docker ps` state,
edge nginx `/home/ubuntu/edge/nginx/edge.d/*.hosts` + Caddy routing, VPS `.env`
contents) is **UNKNOWN** below and must be re-verified when the VPS returns.
No restarts/edits were attempted.

What is known without the VPS (Cloudflare DNS dumps `C:/Users/HP/tmp/cf-zone-dns.json`,
`cf-sv-dns.json`, read 2026-12-12): all `*.aiazimara.com` portfolio hosts below are
`A → 57.130.80.158, proxied=true`; `securevoiceai.me` apex is **grey-cloud**
(`A → 57.130.80.158, proxied=false`, www CNAME proxied); `shield.securevoiceai.me`
and `azimara.securevoiceai.me` are `CNAME → *.cfargotunnel.com, proxied=true`
(Tunnel today). So DNS is already on Cloudflare; the work is replacing the
VPS/Tunnel origin with Workers/Pages/Containers origins, not DNS moves.

## 2. Per-app inventory (local newest source + CF path)

Effort: S ≤ ~2 days, M ~1 week, L multi-week, XL program-level. Order = recommended
migration sequence (easiest/highest-value first).

| # | Subdomain | Stack (local evidence) | Newest source + evidence | CF target | Blockers | Effort |
|---|---|---|---|---|---|---|
| 1 | voicebridge.aiazimara.com | Next.js, Prisma **SQLite** (`db/custom.db`), 14 `src/app/api` routes, AssemblyAI voice; no WS/cron found. `.env` keys: DATABASE_URL, ASSEMBLYAI_API_KEY/AGENT_ID, SESSION_SECRET, MASTER_KEY, DATA_ENCRYPTION_KEY | `C:/Users/HP/Desktop/Projects/voicebridge` — HEAD `e7bc403` 2026-09-10, pkg v0.2.1, but `src` touched 2026-11-16 (`middleware.ts`). **Caveat: oldest HEAD of the set; VPS copy may be newer — UNKNOWN, verify before build.** Build: `next build` (+`copy-standalone.mjs`) | **Workers via OpenNext + D1** (Prisma SQLite→D1) | SQLite→D1 schema port; session/encryption keys → Worker secrets. AssemblyAI stays external API | S |
| 2 | flow.aiazimara.com | Next.js v0.2.1, Prisma **SQLite** (`db/custom.db`), 3 routes under `src/app/api`, `mini-services/` empty, contracts/ present. `.env`: DATABASE_URL only (`.env.production.example` also present) | `D:/AI AZIMARA(AAA)/AZIMARA FLOW` — HEAD `58da3b6` 2026-11-27, working tree + files 2026-12-05 (dirty: `.env` deleted, `.gitmodules` added). Newest *files* of the Flow/Mesh pair | **Workers via OpenNext + D1** | Dirty tree must be frozen/committed first; contracts/onchain scripts stay off-Worker (CI/scripts only) | S |
| 3 | rhestra.aiazimara.com | Next 15.5/React 19 inner app `rhestra/` (v0.1.0, 23 api routes); **no Prisma** — authoritative store is fs JSON `.data/rhestra-state.json`; PG is write-only projection, Redis optional lock/ratelimit (`ioredis`, `pg` deps). Caddy/compose: `docker-compose.yml` PG16+Redis7 loopback-only. `.env.example`: POSTGRES_*, DATABASE_URL, REDIS_URL, RHESTRA_LOCK_BACKEND, RHESTRA_RATELIMIT_BACKEND | `C:/RHESTRA` (canonical per assignment) — HEAD `cc41756` 2026-12-12T11:37, `rhestra/src` latest 2026-12-12. **Divergent twin:** `C:/Users/HP/rhestra-final` HEAD `4b2612e` same subject 2026-12-12T11:38, different hashes for same subjects (rewritten history) — diff before building; `rhestra-init` (2026-12-10) stale | **Workers via OpenNext; state → Durable Object (single-writer JSON state) or D1; Redis lock/ratelimit → DO/KV** | fs JSON state is the one hard blocker (needs single-writer replacement, `MIGRATION-POSTGRES-REDIS.md` is the roadmap); Cardano signing keys → secrets/KMS, never client | M |
| 4 | bioforge.aiazimara.com | Next.js v0.2.18, Prisma **SQLite** (`db/custom.db`) + `prisma/schema.postgres.prisma` variant, 16 api routes; `mini-services/{compute-worker,python-worker,shared}` (sandboxed Python compute). `.env`: DATABASE_URL, ATLAS_SECRET_KEY, ATLAS_DATA_DIR, ATLAS_COMPUTE_* (image/cpu/pids), ATLAS_SANDBOX_PYTHON, payment/model-cost keys | `D:/AI AZIMARA(AAA)/BIOFORGE ATLAS` — HEAD `82495ad` 2026-11-27 "release v0.2.18", pkg/src 2026-12-06. Caddyfile confirms prod host = this app on shared VPS (Cloudflare Origin CA) | **OpenNext + D1 for app; compute/python workers → CF Containers** | Sandbox compute cannot run in Workers (no arbitrary Python/fs) — split app (Worker) from compute (Container); ATLAS_DATA_DIR fs state → D1/R2 | M |
| 5 | mesh.aiazimara.com | Next.js v0.2.1, Prisma **PostgreSQL**, 35 api routes, onchain billing tests/deps. `.env`: DATABASE_URL, DATABASE_MIGRATION_URL, SESSION_SECRET (+example: POSTGRES_ADMIN/MESH_MIGRATOR/MESH_APP passwords, ONCHAIN_RPC_URL, TREASURY) | `D:/AI AZIMARA(AAA)/AZIMARA MESH` — HEAD `de60662` 2026-11-25, pkg 2026-11-25. (Not `Desktop/Projects/ProofMesh`, HEAD 2026-08-17 — stale/different) | **OpenNext + Hyperdrive (existing PG stays) or D1** | Local Caddyfile still has unauthenticated `XTransformPort` open-proxy — must not be carried over; PG→D1 is optional (Hyperdrive keeps PG) | M |
| 6 | shield.securevoiceai.me | Next.js v0.3.1, Prisma **PostgreSQL**, 34 api routes, `src/cron/` + `src/workers/runner.ts`, ElevenLabs guardian agents, S3 evidence/audio buckets + Valkey in `.env.example` (S3_ENDPOINT/BUCKET_EVIDENCE/BUCKET_AUDIO, VALKEY_URL, SHIELD_SIGNING_KEY…). Today behind CF Tunnel (DNS evidence above) | `C:/Users/HP/Desktop/Projects/SecureVoiceShield` — HEAD `e301891` 2026-11-25 (merge into deploy hotfix), pkg/src 2026-11-25. Build has pre-gates (`check:data-class`, `check:model-registry`, `check:ports`) — keep them | **OpenNext + Hyperdrive; S3→R2; Valkey→KV/DO; cron → Cron Triggers** | Cron/worker runner → Trigger-scheduled Worker or Container; evidence retention jobs; signing keys → secrets | M |
| 7 | tracewarden.aiazimara.com | Monorepo v0.4.7: `apps/web` Next.js (@tracewarden/web v0.1.0) + `services/api` **FastAPI/uvicorn + Alembic** (SQLite `tracewarden.db` present) + many Python services (miner-runtime, validator-runtime, trace-ingestion, benchmark-foundry, evidence-verification, remediation-sandbox). Infra: clickhouse/k8s/docker dirs | **`C:/TRACEWARDEN`** — HEAD `0dcd876` 2026-12-11, pkg v0.4.7 (2026-12-11), newest. **Stale:** `C:/Users/HP/tmp/tracewarden` v0.4.3, mtime 2026-12-10, **no `.git`** (its `git log` silently inherits parent `tmp` repo — ignore); `tw041.tgz` (2026-12-10) older still | **Web: OpenNext. API/services: CF Containers (FastAPI/Python cannot run in Workers)** | Python services are long-running/miner/validator loops → Containers or keep on VPS behind Tunnel interim; ClickHouse currently no CF equivalent (external/Container) | L |
| 8 | securevoiceai.me (apex, grey-cloud today) | Next.js v0.2.54, Prisma **PostgreSQL**, 105 api routes, `mini-services/realtime` (WS+presence on :4000 per Caddyfile), ElevenLabs+Deepgram voice, dial worker (`src/worker/dial.ts`), huge `docker-compose.yml`+blue/green. `.env` keys incl. ELEVENLABS_*, DEEPGRAM_API_KEY, PADDLE_*, RESEND_*, POSTHOG_*, DATABASE_URL, PRIVACY_MASTER_KEY | `C:/Users/HP/Desktop/Projects/SecureVoiceai` — HEAD `95c403b0` 2026-11-25, src 2026-11-26, dirty (agent route etc). **Stale twins:** `securevoice-ai` (HEAD 2026-11-16, same v0.2.54), `sv-next` (2026-08-31), `Desktop/SecureVoiceai` (empty shell), `~/sv-ladder`, `~/sv-landing-carry` fragments | **OpenNext + Hyperdrive (PG); realtime WS → Durable Objects; voice media stays providers (ElevenLabs/Deepgram)** | Largest route surface; WS presence fan-out needs DO redesign; telephony/dial worker → Container/Queue; apex DNS must flip grey→proxied at cutover | L |
| 9 | azimara.securevoiceai.me | Next.js v0.13.5, Prisma **CockroachDB**, 75 api routes, `mini-services/range-engine` = socket.io server on :3003 (deck live uplink, per Caddyfile — historically exposed via the `XTransformPort` proxy, since pinned). `.env`: DATABASE_URL, COCKROACH_DATABASE_URL, NIM/NVIDIA_*, HF_*, ELEVENLABS_*, AZIMARA_OWNER_*/AUTH_SECRET/ENGINE_TOKEN/EDGE_SECRET… (names only) | `D:/AI AZIMARA(AAA)/Ai  AZIMARA SECURITY (AAS)` — HEAD `50c8e19` 2026-11-24, pkg/src 2026-11-24 (last commit also wired real perimeter telemetry) | **OpenNext + Hyperdrive-compatible PG-wire (Cockroach external) or D1 migration; socket.io range engine → Durable Object** | CockroachDB has no D1 equivalent — keep external via Hyperdrive or schedule a PG/D1 migration; socket.io → DO (no socket.io as-is) | L |
| 10 | crucible.aiazimara.com | npm-workspaces monorepo v0.1.0: `apps/web` **Next 16/React 19**, `apps/api` **Hono** (`@hono/node-server`), `apps/{keeper,funder,juror,fork-host}`, ~19 packages (indexer, forge-runner, cidstore, stamp-solana, chain, warden…), `compose.yaml` 32KB + `compose.vps.yaml`. `.env` keys incl. RPC/SEPOLIA/MAINNET URLs, PRIVATE_KEY/KEEPER_PRIVATE_KEY, AI provider keys, NEXT_PUBLIC_* chain config (names only) | `C:/Users/HP/Desktop/Projects/crucible` — HEAD `c106372` 2026-12-08, tree 2026-12-08, dirty (api `app.ts` etc). **Stale:** `C:/Users/HP/tmp/crucible-hotfix` pkg mtime 2026-11-14; `crucible-scratch/-verify/-worktrees` fragments | **Web: OpenNext. API: Workers (Hono is Worker-native — drop `@hono/node-server`). keeper/indexer/funder/juror loops: CF Containers or Cron/Queue workers** | Long-running chain loops + private keys are the blocker (keys in Worker secrets/KMS, never in repo/env files shipped); Solana/EVM RPC stays external | L |
| 11 | tribunal.aiazimara.com | Next.js v0.2.1, Prisma **PostgreSQL**, 123 api routes; `mini-services/{temporal-worker,billing-scheduler,kafka-consumer,grpc,marshal,…}`; `.env`: TEMPORAL_ADDRESS/API_KEY, KAFKA_BROKERS, LIVEKIT_*, PAYSTACK_*, TRIBUNAL_KMS_KEY, STRIPE_* (names only). Caddyfile documents prior plaintext/no-edge-cap defects (fixed in tree) | `C:/Users/HP/Desktop/Projects/Tribunal` — HEAD `50aa7e6` 2026-11-25, docker-compose/src 2026-11-26, dirty (CI/release workflows). (`Desktop/Tribunal` = only a `.next` husk — ignore) | **Tunnel interim → Containers for Temporal/Kafka/LiveKit-adjacent workers; OpenNext+Hyperdrive only for the Next tier in phase 2** | Temporal+Kafka+LiveKit have no Workers equivalents — this app cannot be Worker-only; needs Containers/external services or re-architecture (Queues/Workflows) | XL |

Common pattern: 9/11 are Next.js with `next build` + standalone copy scripts
(`bun .next/standalone/server.js` start) — all are OpenNext candidates; the
differentiators are state (SQLite→D1 easy; PG→Hyperdrive easy; Cockroach→keep
external), fs state (Rhestra, BioForge compute), websockets (SecureVoiceAI
realtime, AAS socket.io → Durable Objects), cron (Shield → Cron Triggers),
and non-Node long-runners (Tracewarden FastAPI/miners, Tribunal
Temporal/Kafka, Crucible keeper/indexer, BioForge Python compute →
CF Containers).

Stale/divergent copies flagged (do not build from these):
- SecureVoiceAI: `securevoice-ai` (Nov 16) < `SecureVoiceai` (Nov 25/26); `sv-next` Aug 31; `Desktop/SecureVoiceai` empty.
- Tracewarden: `tmp/tracewarden` v0.4.3 Dec 10 (no `.git`) and `tw041.tgz` < `C:/TRACEWARDEN` v0.4.7 HEAD Dec 11.
- Rhestra: `rhestra-final` (rewritten-history twin, Dec 12) vs canonical `C:/RHESTRA` (Dec 12) — diff required; `rhestra-init` Dec 10 stale.
- Crucible: `tmp/crucible-hotfix` Nov 14 < `Desktop/Projects/crucible` Dec 8.
- Mesh: `Desktop/Projects/ProofMesh` Aug 17 ≠ `AZIMARA MESH` Nov 25 (verify against VPS hostname when up).
- Shield: `shield-deploy.tar.gz`/`shield-build.tar.gz` (Nov 16–17, contain `.next`+`.env`) < `SecureVoiceShield` source Nov 25; `Shieldledger` is a different/older project.
- `ai-azimara-vps.tar.gz` (Nov 26) and `aia-stale-backup-20261212.tar.gz` (today) are **apex-site (`aia/`) copies, not portfolio apps** — excluded, despite today's date.

## 3. Transfer plan for VPS-only/newer source (when VPS returns)

UNKNOWN until re-probed: actual VPS dirs, containers, ports. Director to direct
the transfer — this inventory deliberately copied **no** data/secrets off the VPS.
On recovery, in order:

1. Read-only recon: `docker ps --format`, `docker compose ls`, `ls ~ /mnt/data /srv /opt`,
   edge configs (`/home/ubuntu/edge/nginx/edge.d/*.hosts`, Caddyfiles), per-app
   compose file + `.env` **key names only** + git HEAD/log-1 + `package.json` version/scripts.
2. Diff VPS HEAD/mtimes against §2 verdicts per app; any VPS copy newer than the
   local verdict above **wins** (expected risk: VoiceBridge Sep HEAD, Tribunal workers).
3. Rsync source-only (exclude `.env*` values, `node_modules`, `.next`, `db/*.db`,
   `.data/`, volumes) to a staging dir, e.g.
   `rsync -avz --exclude .env* --exclude node_modules --exclude .next --exclude 'db/*.db' ubuntu@57.130.80.158:<VPS_APP_DIR>/ C:/cf-staging/<app>/`
   — exact `<VPS_APP_DIR>` per app comes from step 1 (likely `~/<app>` or `/mnt/data/<app>`; currently UNKNOWN).
4. Secrets move separately via CF dashboard/`wrangler secret` by the director — never through this repo.

## 4. Recommended first two migrations

1. **VoiceBridge (S)** — smallest SQLite Next app (14 routes, external AssemblyAI):
   proves the OpenNext + Prisma-SQLite→D1 pattern end-to-end. *Precondition: confirm VPS copy is not newer (local HEAD is the oldest in the set).*
2. **Rhestra (M)** — highest value: canonical source is here, newest in the portfolio
   (HEAD 2026-12-12), and its PG-projection/Redis-adapter migration is already
   designed (`MIGRATION-POSTGRES-REDIS.md`); the fs-JSON→DO/D1 state replacement is
   the one real task. (Flow is equally S and should fast-follow using VoiceBridge's D1 pattern.)

Tribunal last (XL, Containers/Tunnel interim); Tracewarden/Crucible split-tier
(Worker front + Container workers) in the middle phase.
