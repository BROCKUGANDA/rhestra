# RHESTRA — Architecture Decision Records (index)

Distilled 2026-12-12 from evidence already in the repo. Each entry records a
decision **already embodied in code/docs**; no new decisions are invented here.
Sources are cited per entry.

| ID | Decision | Status |
| --- | --- | --- |
| ADR-001 | JSON file store stays authoritative; Postgres is a write-only projection (phase 1) | Accepted (phase 1) |
| ADR-002 | App embeds compiled commitment spend code instead of importing the off-chain package | Accepted |
| ADR-003 | TypeScript engine stays authoritative for app state; on-chain publish does not advance engine state | Accepted (preprod slice) |
| ADR-004 | Simulated chain is labelled as such; preprod reads come only via the Koios adapter | Accepted |
| ADR-005 | Single-process lock/limiter by default; Redis backends are opt-in and fail soft | Accepted (phase 1) |
| ADR-006 | Operator wallet is a hot wallet, preprod-only; no mainnet configuration exists | Accepted (explicit constraint) |
| ADR-007 | Payments are sandbox-honest: no keys → disclosed sandbox ledger, never fake success | Accepted |

## ADR-001 — JSON store authoritative, Postgres write-only projection

- **Context:** The audit baseline was a single-process JSON file store with
  `DATABASE_URL` reserved but unread (`AUDIT-REPORT.md` §3, §7.5;
  `MIGRATION-POSTGRES-REDIS.md` "Why").
- **Decision:** Keep `.data/rhestra-state.json` (atomic rename writes, structural
  validation on load) as the only authoritative store and only read path.
  Postgres receives snapshot/commitment projections after each JSON persist,
  behind `DATABASE_URL`; reads never come from Postgres in phase 1.
- **Consequences:** Multi-instance serving remains unsafe until read-through
  cutover (migration steps 4–5 are not done). Projection adds observability
  without a second source of truth. (`MIGRATION-POSTGRES-REDIS.md` phase-1
  design + "Honest limitations"; `AUDIT-REPORT.md` §1.)

## ADR-002 — Embedded spend code in the app, not a cross-package import

- **Context:** The Next.js app (`rhestra/`) must build/submit the initial-lock
  transaction against the deployed commitment validator
  (`commitment.commitment.spend`, parameterised
  `system_start_ms=1655683200000`, `slot_length_ms=1000`).
- **Decision:** The app embeds that validator's compiled code in
  `rhestra/src/server/chain/commitment-spend-code.ts`, generated verbatim from
  `blueprint/plutus.json`, rather than importing the `off-chain/` package at
  runtime. A unit test asserts the parameterised address/hash so a stale copy
  fails loudly after any on-chain rebuild; the embedded code is regenerated
  after rebuilding the on-chain component.
- **Consequences:** The app bundle cannot silently drift from the deployed
  script, but regeneration is a manual step after every on-chain rebuild.
  (`docs/ONCHAIN-PUBLISH.md` ¶1–2; current hash/address in `DEPLOYMENT.md`
  seventh update.)

## ADR-003 — TS engine authority boundary vs on-chain publish

- **Context:** `POST /api/chain/publish` can lock a Draft commitment on
  preprod for real, while the product lifecycle (fund → settle → …) is
  enforced by the TypeScript transition matrix (`TRANSITIONS` in
  `rhestra/src/lib/protocol/types.ts`, enforced in
  `rhestra/src/server/engine.ts`).
- **Decision:** "The TS engine stays authoritative for app state — the
  commitment remains `draft` in-engine until the normal simulated publish
  transition runs." On-chain publish only stamps `onchainTxHash` and a
  `publish` entry in `txs`. Fund/settle on-chain wiring is follow-up scope.
- **Consequences:** Engine state and chain state can legitimately diverge in
  the publish slice; consumers must not read engine `draft` as "not on-chain".
  The security review also records that Plutus validators run on spend, not
  creation, so publish invariants bind only the honest entry path
  (`SECURITY-REVIEW.md` residual risk 1). (`docs/ONCHAIN-PUBLISH.md` ¶1,
  "Follow-ups".)

## ADR-004 — Simulated chain labelled; preprod only via Koios read adapter

- **Context:** The app originally presented `ChainSim` slot/block/epoch with
  no disclosure, violating the no-simulated-data-as-real rule.
- **Decision:** `ChainState.mode: "simulated"` is set by the simulator
  snapshot and rendered as a "Simulated chain" chip. Real preprod reads come
  through the Koios adapter (`rhestra/src/server/koios.ts`,
  `shouldUseKoiosPreprod`); on cold start the mode may read `simulated` until
  the first Koios refresh lands, then flips to `preprod`.
- **Consequences:** Honest labelling at the cost of a transient mode on cold
  start (the deploy health gate deliberately does not assert `mode`).
  (`AUDIT-REPORT.md` §4.1; `docs/DOMAIN-DEPLOYMENT.md` update procedure;
  remote `deploy.yml` health-gate comment, fetched 2026-12-12.)

## ADR-005 — Single-process lock by default, Redis opt-in with fail-soft

- **Context:** The protocol mutex, rate limiter and idempotency cache are
  in-process; two instances would keep separate locks/limiters/files.
- **Decision:** Defaults stay memory/JSON. `RHESTRA_LOCK_BACKEND=redis` /
  `RHESTRA_RATELIMIT_BACKEND=redis` switch behind the existing interfaces;
  every adapter fails soft to the in-memory default on connection errors
  (throttled warning, request proceeds). Unknown values fall back to memory.
- **Consequences:** Availability is traded for exclusion during a Redis
  outage; sync rate-limit callers remain in-process even with Redis enabled;
  idempotency is still in-memory. No live Redis/Postgres verification exists
  (fake-client tests only). (`MIGRATION-POSTGRES-REDIS.md` design, env table,
  limitations 1–4.)

## ADR-006 — Hot operator wallet, preprod only

- **Context:** One-action publish needs autonomous signing by the server.
- **Decision:** The operator mnemonic/wallet file lives outside the repo
  (mode 600), in process memory/env only; provider construction hard-codes
  preprod network id 0. There is **no mainnet configuration switch**.
- **Consequences:** Acceptable for preprod testnet only. Mainnet publishing
  authority must move to multisig/hardware before any funded mainnet use;
  do not reuse this service with a funded mainnet mnemonic in env.
  (`docs/ONCHAIN-PUBLISH.md` "Security notes".)

## ADR-007 — Sandbox-honest payments

- **Context:** Billing must work in demo/dev without a live PSP, without
  fabricating settled payments.
- **Decision:** `getPaymentProvider()` selects Paystack only when
  `PAYSTACK_SECRET_KEY` is configured; otherwise a disclosed sandbox provider
  runs (`rhestra/src/server/payments/`). The audit records the endpoint
  answering 503 without keys as the honest behaviour in that path; webhooks
  are HMAC-verified and idempotent when Paystack is configured.
- **Consequences:** Checkout cannot be presented as real revenue until keys
  are configured and verified end-to-end. (`AUDIT-REPORT.md` §1;
  `rhestra/src/server/payments/index.ts`, `sandbox.ts`, `paystack.ts`;
  `rhestra/README.md` "Payments".)
