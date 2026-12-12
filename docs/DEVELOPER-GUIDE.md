# RHESTRA — Developer Guide

App version: `0.3.1-hackathon` (`PROTOCOL_VERSION`,
`rhestra/src/lib/protocol/types.ts:554`). There is no URL versioning; the
protocol version constant + OpenAPI contract (`GET /api/openapi`) are the
versioning surface.
All routes are under `rhestra/src/app/api/` (same-origin only).

## API surface (route files as present 2026-12-12)

| Route file | Methods | Purpose |
| --- | --- | --- |
| `api/health/route.ts` | GET | Health probe (`ok:true` gate for deploys) |
| `api/protocol/route.ts` | GET | Full protocol snapshot |
| `api/chain/route.ts` | GET | Chain state (simulated or Koios preprod tip) |
| `api/chain/publish/route.ts` | POST | Publish a Draft commitment on preprod (operator service) |
| `api/commitments/route.ts` | GET, POST | List/create commitments |
| `api/commitments/[id]/route.ts` | GET | One commitment |
| `api/commitments/[id]/actions/route.ts` | POST | Lifecycle dispatch (publish/fund/settle/expire/dispute/recover/refund/attest/evidence) |
| `api/pools/route.ts` | GET, POST | Liquidity pools + deposits/withdrawals/reservations |
| `api/evidence/route.ts` | GET, POST | Evidence registry (hash publication, attestation) |
| `api/waterfall/route.ts` | POST | Settlement waterfall preview |
| `api/governance/route.ts` | GET, POST | Parameters + change history |
| `api/billing/route.ts` | GET, POST | Plans, checkout, invoices, subscriptions |
| `api/wallet/route.ts` | GET, POST | Wallet descriptor / simulated CIP-30 flow |
| `api/intelligence/route.ts` | GET, POST | Six read-only analyst agents + scenarios |
| `api/session/route.ts` | GET, POST, DELETE | Session read / sign-in / sign-out |
| `api/auth/signin/route.ts`, `api/auth/signup/route.ts` | POST | Email auth entry points |
| `api/stream/route.ts` | GET | SSE live event feed |
| `api/openapi/route.ts` | GET | OpenAPI 3.1 contract for SDK generation |
| `api/webhooks/route.ts` | GET, POST | Generic webhook receiver surface |
| `api/webhooks/paystack/route.ts` | POST | Paystack HMAC webhooks |

## Auth model

- Signed HttpOnly HMAC-SHA256 session cookie, 8h, SameSite=Lax, Secure in
  production; five roles (visitor/member/oracle/arbitrator/governance) with
  one shared capability map (`rhestra/src/lib/protocol/rbac.ts`, enforced
  server-side in `rhestra/src/server/authz.ts`, mirrored in UI —
  `rhestra/README.md`).
- Demo session gate: OFF by default everywhere. `POST /api/session` demo
  mode requires `RHESTRA_DEMO_SESSIONS=enabled`; in production additionally
  `RHESTRA_DEMO_SESSIONS_ALLOW_PROD=true`
  (`rhestra/src/server/config.ts:76-79`, `api/session/route.ts:49-53`).
  Leaving both unset in prod is the safe posture; see
  `docs/MAINNET-READINESS.md` B3.
- `POST /api/chain/publish` additionally requires the `publish` capability
  (member/governance, org-scoped) — `docs/ONCHAIN-PUBLISH.md`.

## Operator environment (publish service, server-side only)

From `docs/ONCHAIN-PUBLISH.md` configuration table:
`RHSTRA_OPERATOR_MNEMONIC`|`RHESTRA_OPERATOR_MNEMONIC`,
`RHESTRA_OPERATOR_WALLET_FILE`|`RHSTRA_OPERATOR_WALLET_FILE`,
`DEMETER_KEY`|`DEMETER_API_KEY`, `RHESTRA_DEMETER_KEY_FILE`
(default `/home/vader/rhestra-preprod-wallet/demeter.key`),
`KOIOS_PREPROD_KEY`, `PREPROD_SYSTEM_START_MS` (default 1655683200000),
`PREPROD_SLOT_LENGTH_MS` (default 1000), `RHESTRA_WSL_DISTRO` (default
`Ubuntu`). Wallet/key files live outside the repo, mode 600.
Unconfigured publish endpoint answers 404 and constructs no provider/wallet.

App env (selection): `SESSION_SECRET` (`>=32` chars in prod),
`PAYSTACK_SECRET_KEY` (absent -> sandbox provider),
`NEXT_PUBLIC_SITE_URL`, `RHESTRA_CONTACT_EMAIL`, `KOIOS_PREPROD_KEY` /
`RHESTRA_CHAIN_MODE` (Koios read selection, `rhestra/src/server/koios.ts`),
`RHESTRA_LOCK_BACKEND` / `RHESTRA_RATELIMIT_BACKEND` / `REDIS_URL` /
`DATABASE_URL` (phase-1 switches, `MIGRATION-POSTGRES-REDIS.md`).

## SDK / off-chain builders

`off-chain/src/index.ts` re-exports the framework-agnostic core
(`contract.ts`: `GiftCardContract`, `getGiftCardValidators`, …); node-only
helpers (blueprint from disk, wallet-from-env) sit behind the
`rhestra-off-chain/node` subpath (`node.ts`) so they never reach a browser
bundle. Commitment builders: `off-chain/src/commitment.ts`
(`createCommitment`, fund/settle builders; `commitment-data.ts` datum
mapping), CLI: `off-chain/src/cli.ts`, generated blueprint bundle:
`off-chain/src/blueprint.generated.ts` (rebundled by test pretest).
The Next app does NOT import this package at runtime for publish; it embeds
compiled spend code (ADR-002 in `docs/ADR-INDEX.md`).

## Rate limits & idempotency (as implemented — honest gaps)

Implemented (per-IP sliding window unless noted; sync in-process limiter):
middleware mutations 120/min (`rhestra/src/middleware.ts:91`), signin
10/min, signup 6/min, session 30/min, chain-publish 10/min, Paystack
webhook 60/min. 429 + Retry-After.
Idempotency: `x-idempotency-key` supported on commitments create, commitment
actions, pools, governance, billing (`rhestra/src/server/idempotency.ts`) —
the cache is **in-memory only**, so it does not survive restart or span
instances. ABSENT today: cross-instance idempotency, Redis enforcement for
the sync limiter callers (they still count locally even with
`RHESTRA_RATELIMIT_BACKEND=redis`), and any rate-limit/idempotency guarantee
on routes not listed above (`MIGRATION-POSTGRES-REDIS.md` limitations 1, 3).
