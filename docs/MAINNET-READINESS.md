# RHESTRA — Mainnet Readiness Checklist

Status date: 2026-12-12. Basis: `AUDIT-REPORT.md` (incl. addenda to
2026-12-11), `SECURITY-REVIEW.md`, `MIGRATION-POSTGRES-REDIS.md`,
`DEPLOYMENT.md`, `docs/ONCHAIN-PUBLISH.md`. The master prompt is not in this
repo, so readiness items and failure scenarios below are those evidenced in
these files; anything without repo evidence is marked missing, not assumed.

**Verdict: NOT mainnet-ready.** Blockers B1-B6 must clear first.

## Blockers

| # | Criterion | Status | Evidence |
| --- | --- | --- | --- |
| B1 | Validators independently audited | Missing | "Unaudited" in `AUDIT-REPORT.md` addenda + `DEPLOYMENT.md`; `SECURITY-REVIEW.md` is internal review, not an audit |
| B2 | Publish invariants bound on-chain | Missing | Validators run on spend, not creation; fund branch does not re-check locked collateral (`SECURITY-REVIEW.md` residual 1) |
| B3 | Demo session gate safe in prod | Partial | Default-off (`rhestra/src/server/config.ts:76-79`); prod also needs `RHESTRA_DEMO_SESSIONS_ALLOW_PROD=true`. Discipline is operational |
| B4 | Multi-instance-safe store/lock/limiter | Missing | JSON sole authoritative store; sync limiter in-process; idempotency in-memory; Redis/PG fake-client tests only (`MIGRATION-POSTGRES-REDIS.md`) |
| B5 | No hot wallet holding mainnet funds | Missing (by design) | Operator mnemonic in process memory; preprod network id 0 hard-coded; no mainnet switch (`docs/ONCHAIN-PUBLISH.md`) |
| B6 | Per-actor wallet credentials | Missing | Party pkh falls back to operator wallet (`docs/ONCHAIN-PUBLISH.md`); listed as follow-up |

## Readiness items

| Criterion | Status | Evidence |
| --- | --- | --- |
| Production build passes | Done 2026-12-10 (re-verify at release) | `AUDIT-REPORT.md` sections 2, 5 |
| Verify suites pass from fresh state | Done 2026-12-10 | `AUDIT-REPORT.md` section 5; suites share mutable `.data`, reset between runs |
| Security headers (CSP nonce, HSTS, X-Frame DENY, nosniff) | Done | `AUDIT-REPORT.md` section 1 (live curl at audit time) |
| Session secret fail-fast in prod | Done | `AUDIT-REPORT.md` section 4.4 |
| Corrupt store backed up, not silently reseeded | Done | `rhestra/src/server/store.ts` (`backupCorruptFile`), audit section 4.2 |
| Simulated chain labelled | Done | `AUDIT-REPORT.md` section 4.1; `ChainState.mode` |
| Aiken validators compile/check clean | Done (internal) | `SECURITY-REVIEW.md` verification: `aiken check` 51 checks 0 errors |
| Preprod deployment live, current script recorded | Done (preprod only) | Current spend hash `1c766737...a8ff3` (`DEPLOYMENT.md` seventh update; `docs/ONCHAIN-PUBLISH.md`) |
| Full lifecycle settled on preprod | Done (preprod, 2026-12-11) | `AUDIT-REPORT.md` attempt 4 addendum; two 15 ADA commitments permanently locked at superseded script (min-UTxO) — lesson, not mainnet evidence |
| Postgres/Redis live verification | Missing | `MIGRATION-POSTGRES-REDIS.md`: no live verification yet |
| Post-submit reconciliation job | Missing | Manual explorer checks only (`docs/ONCHAIN-PUBLISH.md` follow-ups) |

## Failure scenarios evidenced in repo (section 13 mapping)

| Scenario | Handling today | Evidence |
| --- | --- | --- |
| Wallet unavailable/rejected/wrong-network/timeout/insufficient ADA | Simulated harness, 5 failure modes | `rhestra/README.md` Wallets |
| Submit timeout / uncertain outcome | 502 `submit_uncertain`, never auto-resubmit, manual reconcile | `docs/ONCHAIN-PUBLISH.md`; `api/chain/publish/route.ts:142` |
| Provider auth failure | 503, no provider constructed when unconfigured (404) | `docs/ONCHAIN-PUBLISH.md` endpoint contract |
| Provider read outage (Koios) | Last-good tip, then simulated fallback | `rhestra/src/server/koios.ts:147-156` |
| Corrupt JSON store | Backed up to `.corrupt-<ts>`, logged, reseeded | `store.ts:76-104`; audit 4.2 |
| Rate-limit log flooding | Warn throttled 1/key/60s | `AUDIT-REPORT.md` 4.3 |
| Settlement lines below ledger min-UTxO | Builder refuses; funds can lock at deployed script | `AUDIT-REPORT.md` 2026-12-11 recovery addendum (30 ADA preprod) |
| Permissionless expiry/refund timing | Pinned to datum payees; timing/griefing surface only | `SECURITY-REVIEW.md` residual 4 |
