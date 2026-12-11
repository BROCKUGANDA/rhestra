# RHESTRA — Backend / Protocol Audit Fixes

Date: 2026-12-11 · Scope: `rhestra/src/server/*`, `rhestra/src/lib/protocol/*`,
`on-chain/validators/commitment.ak` (+ `lib/protocol.ak` read-only),
`off-chain/src/commitment.ts` (builder companion to the validator fix).
Method: every finding below was first reproduced by a failing test
(`rhestra/tests/audit.test.ts`, 22 tests; 4 new Aiken tests), then fixed,
then re-verified. No schema-breaking changes; JSON store remains authoritative.

Coordination note: during this audit the frontend worker landed route-layer
fixes in the working tree under `rhestra/src/app/api/**` (auth-before-replay,
governance parameter bounds, billing org checks/leak, stream cancel,
evidence/wallet/waterfall validation). Those files were **not** authored
here and were left untouched; findings #3/#14/#15/#21 marked `[route]` were
verified present and are pinned by regression tests in `audit.test.ts`.
The director should attribute/commit them with the frontend work.

## Findings fixed

| # | Sev | Finding | Location | Repro test | Fix |
|---|-----|---------|----------|------------|-----|
| 1 | **High** | `ExpireUnfunded` (permissionless) asserted only provider refunds; the locked collateral in the same UTxO could be pocketed by any submitter as an unrestricted extra output | `on-chain/validators/commitment.ak:467` (`collateral_back`) | `fail_expire_unfunded_collateral_pocketed` (Aiken, failed pre-fix) | Refunds + collateral consume outputs sequentially (`take_payout` pool); originator collateral return asserted. Builder companion: `off-chain/src/commitment.ts:517` + test assertion |
| 2 | **High** | Idempotency check-then-act race: concurrent duplicates all miss the cache before the first records, then all execute (double deposit/fund). Digest also unbound to endpoint/commitment/caller, so keys replayed across commitments, routes, and sessions | `rhestra/src/server/idempotency.ts:26,52,68` | `concurrent duplicate pool deposits…` + digest unit tests (failed pre-fix) | Digest now binds method+path+session cookie+key+body. Cache miss claims the digest in-flight; concurrent duplicate gets 409 `idempotent_in_flight`; post-completion retry replays. Claims expire after 120 s on never-recorded paths |
| 3 | **High** `[route]` | Governance accepted any bps value up to 1e11 (e.g. `settlementFeeBps=200000` → fee ≫ input, negative remainder) | route `PARAM_BOUNDS` (concurrent worker) + defense-in-depth `rhestra/src/server/waterfall.ts:70` | `governance rejects bps parameters above 100%` | Per-param bounds at the route (bps ≤ 10000); waterfall itself now throws on fee+penalty > 100% |
| 4 | Medium | Waterfall dropped the principal rounding residue when every share floored to 0 (`conservation.difference ≠ 0`) — RESEARCH §5 rule 10 | `rhestra/src/server/waterfall.ts:162` | `conserves when every principal share floors to zero` | Create first-reservation principal line carrying the residue (mirrors Aiken `lines_from_shares` + existing yield branch); residue notes now name the reservation so `executeSettlement` attribution matches |
| 5 | Medium | Pro-rata shares computed with `Math.floor(a*b/d)` lose integer precision above 2^53 (off-by-whole-units at ~1e15 lovelace; API accepts up to 1e15) | `waterfall.ts:41` `mulDivFloor`; `engine.ts:380` derived yield | `computes pro-rata shares with exact integer math at large magnitudes` (float share …030 vs exact …029) | BigInt `mulDivFloor` for fee/penalty/yield-due/shares/refund split and engine-derived repayment |
| 6 | Medium | Fee+penalty > 100%, negative/NaN/fractional repayment inputs silently produced negative pools and broken conservation | `waterfall.ts:58-73` | `rejects fee + penalty above 100%…`, `rejects negative, fractional and NaN…` | `requireSafeInt` guards: repayment ≥ 0 safe int, each bps 0..10000, fee+penalty ≤ 10000 (mirrors Aiken ExecuteSettle asserts); refund split likewise |
| 7 | Medium | `prepareSettlement` validity guard was dead code (`now > maturity && status !== "funded"` can never fire: the transition guarantees `funded`), so maturity-expired commitments could settle on the normal path, bypassing MaturityDefault + penalized late settlement | `rhestra/src/server/engine.ts:329` | `prepareSettlement is blocked once maturity has passed…` | Guard is now `now > maturityAt` → `Validity interval violated` |
| 8 | Medium | Late-settlement penalty never reached the TS waterfall (RESEARCH §5): `authorizeLateSettlement` took no penalty and `executeSettlement` passed none, diverging from the Aiken redeemer | `engine.ts:540,389`; `lib/protocol/types.ts:321` (`latePenaltyBps`) | `late settlement carries the arbitrator penalty into the executed waterfall` | `authorizeLateSettlement(id, penaltyBps=0)` validates + stores `latePenaltyBps`; execute passes it to `computeWaterfall`. **Route gap:** the actions route schema has no `penaltyBps` field yet, so the API still defaults to 0 until the route passes `body.penaltyBps` (one-line follow-up for the route owner) |
| 9 | Medium | Pool accounting: `fundedAmount` via pool never incremented `pool.deployed`; unfunded-expire relieved `reserved` but not `deployed` and never credited `pool.returned` (vs seed semantics `seed.ts:935-942` and refund/settle paths) | `engine.ts:277,463` | `tracks pool deployed/reserved/returned across fund then unfunded expire` | `deployed +=` on fund; expire-unfunded decrements `deployed`, credits `returned` |
| 10 | Medium | Withdrawal double-debited the position (`deposited -=` **and** `withdrawn +=`, so idle fell by 2× and half the balance became unwithdrawable); negative/NaN amounts were not rejected by the engine (`NaN <= 0` is false) and could mint/poison balances | `engine.ts:747,711,729,216` | `withdrawals debit idle position exactly once`, `rejects NaN / fractional / negative pool amounts…`, `rejects NaN / fractional fund amounts and out-of-range yield bps` | `deposited`/`withdrawn` are gross totals (idle = deposited − withdrawn; only `withdrawn` and net `pool.deposited` move). `requirePositiveAmount` (safe positive int) on fund/deposit/withdraw; fund `yieldBps` bounded 0..50000 |
| 11 | Medium | `publishEvidence` stored any string as a "SHA-256" (route regex was the only guard; engine reachable directly) | `engine.ts:647` | `publishEvidence rejects non-hex / wrong-length hashes and normalizes case` | Engine requires `/^[a-fA-F0-9]{64}$/`, stores lowercase, validates `sizeBytes` |
| 12 | Medium | On-chain `PublishCommitment` accepted a datum smuggling `funded_amount`/reservations/`returned_amount` or a negative `collateral_required_bps` — providers fund against the datum, and fabricated reservations corrupt the derived settlement | `commitment.ak:205` | `fail_publish_with_prefunded_datum`, `fail_publish_negative_collateral_ratio` (Aiken, failed pre-fix) | Publish asserts `funded_amount == 0`, `returned_amount == 0`, `reservations == []`, `collateral_required_bps >= 0` |
| 13 | Medium | On-chain fund redeemers accepted unbounded `yield_bps` (TS caps at 50_000) | `commitment.ak:255,284` | `fail_fund_yield_bps_above_cap` (Aiken, failed pre-fix) | `yield_bps <= 50_000` on both fund branches |
| 14 | Medium `[route]` | Billing: anonymous `GET /api/billing` returned other orgs' invoices; `sandbox_pay` settled any org's invoice by reference | route (concurrent worker) | `billing GET does not leak…`, `billing sandbox_pay cannot settle another org's invoice` | No session/no org → `invoices: []`; foreign reference → indistinguishable 404 |
| 15 | Medium `[route]` | Idempotent replay was served **before** auth on commitments/governance/billing/pools/actions routes (cached success to a different/unauthenticated caller); commitments-create digest hashed `null` body so distinct creates collided | routes (concurrent worker) + `idempotency.ts` cookie binding (mine) | `an idempotent replay requires the original caller's session` | Auth → org scope → replay check; create digest covers the real body |
| 16 | Low | Protocol lock: a second `release()` call shifted the queue again, handing the lock to the next waiter while the current holder still owned the critical section | `rhestra/src/server/lock.ts:17` | `a second release() call does not unlock the next holder early` | Per-acquisition `released` flag; double release is a no-op |
| 17 | Low | Session token accepted at its exact `exp` second; `iat` never sanity-checked | `rhestra/src/server/session.ts:69` | `rejects a token at its exp instant…` | `exp <= now` rejected; `iat <= exp` required |
| 18 | Low | `clientIp` took the **first** `X-Forwarded-For` entry — client-supplied and freely spoofable through proxy chains to rotate rate-limit buckets (signin throttling bypass) | `rhestra/src/server/rate-limit.ts:62` | `takes the last X-Forwarded-For entry…` | Take the **last** entry (appended by nearest trusted proxy: Cloudflare/nginx/Caddy); also sweep `lastLoggedAt` with bucket trim |
| 19 | Low | `ChainSim` epoch length was 600 slots (Cardano: 432_000), displaying epoch ≈108000 simulated | `rhestra/src/server/chain.ts:15` | `uses the Cardano epoch length of 432000 slots` | `EPOCH_SLOTS = 432_000` |
| 20 | Low | Store: valid-JSON-but-wrong-shape state file was silently overwritten by reseed (backup only on parse errors); persist timer callback could crash the process on write failure; `pushEvent` ids collided within one millisecond (SSE de-dup drops events) | `rhestra/src/server/store.ts:75,101,127,149` | Manual: planted `{}` → `rhestra-state.json.corrupt-*` preserved, reseeded, `/api/health` 200 | Structural mismatch now backs up via `backupCorruptFile()`; timer write wrapped in try/catch; event ids gain a random suffix |
| 21 | Low `[route]` | SSE stream leaked its ticker on client disconnect (no cancel/abort handling) | stream route (concurrent worker) | Code-verified in diff | `cancel()` + abort listener cleanup |

Also added enabler: `RHESTRA_DATA_DIR` env override in `store.ts`
(default unchanged: `./.data`) so engine/route tests run against an
isolated state file instead of the dev store.

## Audited clean (no change)

- **Transition matrix / actor checks**: every engine action goes through
  `assertTransition`; double-settlement is blocked by terminal `settled` +
  consumed nonce (verify_protocol replay checks pass).
- **Fund pool policy**: category, collateral coverage, available liquidity,
  per-commitment and concentration caps are all checked before any pool
  mutation; `pool.reserved` check-then-act is safe under the protocol lock
  (all mutating routes serialize through `withProtocolLock`).
- **RaiseDispute bond**: treasury check + deduction are synchronous inside
  the lock; no interleaving window.
- **Store coalescing**: `persist()` stringifies at fire time, so writes
  scheduled before later mutations still capture them; rename is atomic.
  (Residual: ~120 ms crash window — accepted for the JSON dev store.)
- **Webhook settlement**: `settleInvoice` check-and-set has no `await`
  between read and write, so concurrent Paystack deliveries + `sandbox_pay`
  cannot double-activate a subscription (JS run-to-complete); `alreadyPaid`
  guard verified by reading `payments/index.ts:105`.
- **Session crypto**: HMAC-SHA256 with `timingSafeEqual`, role whitelist on
  verify; production secret strength enforced in `config.ts` (prior audit).
- **Rate limiter core**: sync sliding-window prune+push is atomic within the
  process; no partial-update race.
- **On-chain datum substitution / replay**: every branch pins the continuing
  datum exactly (`expect_continuing` with `..datum` + explicit fields) and
  bumps `version`; settlement consumes its nonce and UTxO
  (`settlement_consumed` + `no_continuing`). ExecuteSettle/ExecuteRefund
  consume payout outputs sequentially from one pool (F2) — no output can
  satisfy two lines. F1 slot-boundary conversions have dedicated tests.
- **Publish-evidence org scope**: `publish_evidence` maps to the `publish`
  capability, so the existing `requireOrgScope` check covers it.
- **Evidence verify endpoint**: non-hex/wrong-length input returns
  `verified:false` (now also malformed-JSON-safe via route worker fix).

## Remaining risks / follow-ups (not fixed here)

1. **Demo session minting is unauthenticated** (`POST /api/session`): anyone
   can mint governance/oracle/arbitrator cookies. This is the harness the
   verify suites and UI identity switcher depend on, so gating it breaks the
   prescribed fresh-state verification; it **must** be gated (env flag or
   prod-disable) before any real deployment. Same for `providerId` body
   overrides in pools/actions — with the current demo model every session is
   `p_demo`, so provider identity is a UI selector, not an authenticated
   principal.
2. **Actions route gaps** (route owner): pass `penaltyBps` → 
   `authorizeLateSettlement` (#8); `expire` by a foreign-org `member` is not
   org-scoped (only `publish`/`publish_evidence` are).
3. **Validator change ⇒ new script hash**: `blueprint/plutus.json` regenerated
   via `just onchain-build` and `off-chain/src/blueprint.generated.ts`
   rebundled. The deployed preprod script (`eb354e6c…`) is unchanged bytes —
   its ExpireUnfunded collateral gap remains live until a redeploy with the
   new blueprint. The two locked 30 ADA Settling UTxOs (AUDIT-REPORT
   addendum) are unaffected either way. Validators/builders remain
   unaudited beyond this fix list.
4. **In-flight 409 semantics**: a duplicate arriving during execution (slow
   billing `initiate` under lock) receives 409 and should retry; after
   completion it replays the recorded response. Never-recorded claims
   expire after 120 s.
5. **Single-process assumptions**: protocol lock, idempotency cache, rate
   limiter and the JSON store are per-process. Running multiple server
   instances would break mutual exclusion — the documented Postgres/Redis
   migration (AUDIT-REPORT §3) remains future work.
6. JSON numbers > 2^53 still arrive pre-rounded from `JSON.parse`; BigInt
   exactness now covers all intermediate products given the parsed inputs.

## Verification (fresh state, this session)

```
rhestra:  npx vitest run     → Test Files 4 passed, Tests 51 passed (29 pre-existing + 22 audit)
rhestra:  npm run build      → pass
on-chain: aiken check        → Summary 45 checks, 0 errors, 0 warnings (41 pre-existing + 4 new)
off-chain: npm test          → Tests 20 passed | 1 skipped (rebundles new blueprint)
fresh .data -> node scripts/verify_production.mjs → ALL PRODUCTION CHECKS PASS
fresh .data -> node scripts/verify_protocol.mjs   → 48 PASS / 0 FAIL
HTTP spot checks (concurrent idempotent deposit = 1 execution + 5 replays,
credited once; governance 200000bps → 400; anon billing invoices [];
waterfall penaltyBps=50000 → 400; malformed evidence JSON → 400) → all pass
```

Server start used for the suites: `cd rhestra && rm -rf .data &&
SESSION_SECRET=<32+ char> npm run start` (state wiped between suites;
in-memory rate limiter resets on restart). Server left stopped.

## Files changed (this audit)

- `rhestra/src/server/waterfall.ts` — guards, BigInt math, residue line
- `rhestra/src/server/engine.ts` — amount guards, pool accounting, validity
  guard, late penalty, evidence validation, exact derived yield
- `rhestra/src/server/idempotency.ts` — digest binding + in-flight claim
- `rhestra/src/server/session.ts`, `rate-limit.ts`, `lock.ts`, `chain.ts`, `store.ts`
- `rhestra/src/lib/protocol/types.ts` — `Commitment.latePenaltyBps?`
- `rhestra/tests/audit.test.ts` — 22 regression tests (new)
- `on-chain/validators/commitment.ak` — ExpireUnfunded collateral, publish
  invariants, yield cap, 4 new tests; `blueprint/plutus.json` regenerated
- `off-chain/src/commitment.ts` + `commitment.test.ts` — builder returns
  collateral on expire; `off-chain/src/blueprint.generated.ts` rebundled

## Addendum (2026-12-11, residual-risk pass)

Remaining risks #1 and #2 above are now closed:

- **Demo session gate (#1).** `POST /api/session` is disabled by default
  (404 `{error:"not_found", message:"Demo session issuance is disabled."}` —
  the endpoint is not advertised). It mints only when the *server* process
  was booted with `RHESTRA_DEMO_SESSIONS=enabled`, and under
  `NODE_ENV=production` additionally requires
  `RHESTRA_DEMO_SESSIONS_ALLOW_PROD=true` (`config.demoSessionsEnabled` in
  `rhestra/src/server/config.ts`, read live). GET (own/visitor session) and
  DELETE stay ungated. The verify suites (`scripts/verify_*.mjs`, root
  `justfile` `verify` recipe) document that the env must be set on the
  server process; the gate was not weakened for them. Tests:
  `rhestra/tests/demo-session.test.ts` (6 tests: unset → 404, non-`enabled`
  values → 404, dev+enabled → 200, prod+enabled without ALLOW_PROD → 404,
  prod+enabled+ALLOW_PROD → 200, ALLOW_PROD alone → 404). Live spot check:
  prod build booted without the env → POST 404, GET visitor 200.
- **Actions route `penaltyBps` (#2, #8 follow-up).**
  `commitments/[id]/actions` schema now accepts optional
  `penaltyBps` (int 0..10000, matching engine `requireBps`) and passes it to
  `authorizeLateSettlement(id, body.penaltyBps ?? 0)`. Tests in
  `audit.test.ts`: route-level late settlement carries 200 bps into the
  executed waterfall (penalty line 21_000 on 1_050_000 derived repayment,
  conservation 0); 10001 / −1 / fractional → 400. (The other half of #2 —
  org-scoping non-`publish` actions such as `expire` — is unchanged.)
- **Validator residual risks.** Full internal review in `SECURITY-REVIEW.md`
  (not an audit). Five further demonstrated defects were fixed test-first
  (distinct-token collateral not preserved in continuing UTxOs; publish not
  verifying collateral is actually locked; dispute bond unaccounted on the
  settle path; smuggled `bond_paid`/`penalty_bps`; smuggled
  `collateral_released`), each pinned by a new Aiken fail-test that failed
  pre-fix. `aiken check` → 51 checks, 0 errors. **The blueprint script hash
  changed again (commitment spend now `694efdf8…`); nothing was redeployed —
  the live preprod script still lacks this and the earlier fixes until a
  redeploy with the new blueprint.**

Verification (fresh state, demo env on the server process):
`npx vitest run` → 76 passed (incl. the 6 gate + 2 penalty tests);
`npm run build` → pass; `node scripts/verify_production.mjs` →
ALL PRODUCTION CHECKS PASS; `node scripts/verify_protocol.mjs` →
Verification complete (exit 0). Server stopped and `rhestra/.data` removed
afterwards.
