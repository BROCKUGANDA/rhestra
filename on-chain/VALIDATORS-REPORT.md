# RHESTRA — Aiken Validators Report (Commitment Lifecycle + Settlement Waterfall)

Date: 2026-12-10 · Scope: `on-chain/**` only (+ blueprint regeneration via
`just build`). No changes to `C:/RHESTRA/**`, no changes to `off-chain/**`
source, no preprod deployment, **no audit claimed** (these contracts have
never been audited; neither has the ContractsLibrary they do not yet use).

## 1. What was built

| File | Contents |
|---|---|
| `lib/protocol.ak` | `Status` (10 states), `ReservationInfo`, `CommitmentDatum`, `CommitmentRedeemer` (12 constructors), `Line`/`Waterfall`, and the exact money math: `bps_of`, `principal_due`, `yield_due`, `compute_waterfall`, `full_repayment`, `refund_lines` |
| `validators/commitment.ak` | Parameterized spend validator `commitment(system_start_ms, slot_length_ms)` enforcing the full lifecycle, plus 31 tests |
| `validators/giftcard.ak` | Generated sample — **kept** (see §6) |

### Datum (`CommitmentDatum`, mirrors TS `Commitment` in types.ts)

`id`, `originator_pkh`, `beneficiary_pkh`, `oracle_pkh`, `arbitrator_pkh`,
`treasury_pkh`, `asset_policy`/`asset_name` (ADA = `""`/`""`),
`target_amount`, `funded_amount`, `returned_amount`, `status`,
`opens_slot`/`closes_slot`/`maturity_slot` (**slots, Int — not epoch-ms**),
`collateral_amount`, `collateral_policy`/`collateral_name`,
`collateral_required_bps`, `collateral_released`, `settlement_fee_bps`,
`origination_fee_bps`, `provider_yield_bps`, `min_commitment`,
`dispute_bond`, `bond_paid`, `evidence_hash` (32-byte anchor, `""` = none),
`version` (monotonic nonce), `settlement_nonce`, `settlement_consumed`,
`planned_repayment`, `penalty_bps`, `reservations: List<ReservationInfo>`
(`provider_pkh`, `amount`, `yield_bps`, `pool_id`).

### Redeemers (12, named as TS `RedeemerName`)

`PublishCommitment`, `FundCommitment{provider_pkh, amount, yield_bps,
pool_id}`, `CompleteFunding{…same fields}`, `PrepareSettle{repayment_input}`,
`ExecuteSettle{repayment_input}`, `ExpireUnfunded`, `MaturityDefault`,
`RaiseDispute`, `ResolveToFulfillment`, `AuthorizeLateSettlement{penalty_bps}`,
`AuthorizeRecovery`, `ExecuteRefund`.

## 2. Invariants enforced in-validator

- **State machine:** every redeemer pattern-matches the exact TS
  `TRANSITIONS` from-state(s); no skipping (e.g. `PrepareSettle` only from
  `Funded`, `RaiseDispute` only from `Expired`, `ExecuteRefund` only from
  `Recovery`). `FundCommitment` must land strictly below target;
  `CompleteFunding` must land exactly on target (mirrors TS splitting the
  two redeemers; `CompleteFunding` allowed from `Published` too, matching
  engine behavior where one full-target fund goes straight to `funded`).
- **Signers:** originator (Publish), funding provider (Fund/Complete —
  redeemer `provider_pkh` must be in `extra_signatories`), settlement
  oracle (Prepare/Execute), arbitrator (Dispute/Resolve/Late/Recovery).
  `protocol` transitions (Expire/MaturityDefault/Refund) are permissionless
  beyond state+time gates, as in TS.
- **Time (slots → POSIX):** datum stores slots; validator parameters
  `(system_start_ms, slot_length_ms)` convert to POSIX ms for validity-range
  checks (`at_or_after` = entirely ≥ slot, `at_or_before` = entirely ≤ slot,
  `strictly_before` = entirely < slot). Publish requires opens strictly in
  the future; Fund/Complete require tx validity ⊆ [opens, closes];
  ExpireUnfunded uses the TS OR-rule (≥ closes **or** ≥ maturity);
  MaturityDefault requires ≥ maturity.
- **Asset conservation (integer only):** continuing outputs are found by
  exact datum equality at the spent input's address, with the commitment
  asset quantity asserted per transition (unchanged for
  Publish/Prepare/Resolve/Late/Recovery/MaturityDefault;
  `in + amount` for Fund/Complete; lovelace `== in + dispute_bond` for
  RaiseDispute). Terminal transitions must have **no** continuing output
  (`no_continuing`) and every payout line must be paid by a **distinct**
  output (`take_payout` consumes outputs, prefix-preserving) of at least
  `min_utxo_lovelace = 1_000_000` lovelace (TS `ASSETS.minUtxoLovelace` —
  the ledger minimum follows protocol params and remains the builder's job).
- **Publish guards (TS):** collateral > 0 and coverage by integer
  cross-multiplication (`posted × 10_000 ≥ required_bps × target`,
  replacing TS float division); non-empty evidence hash; ADA target ≥
  `min_commitment`; `opens < closes`; fee bps sanity.
- **Duplicate settlement:** `settlement_consumed` flag + `settlement_nonce
  > 0` + `version` increments on every transition + terminal consumption
  with no successor UTxO. Replay of `ExecuteSettle` against a `Settled`
  datum fails (test).
- **Waterfall (exact TS port):** fee `floor(input × settlement_fee_bps /
  10_000)` and penalty `floor(input × penalty_bps / 10_000)` both on the
  **original** input; per-reservation yield floor before summing;
  principal strictly senior to yield (`min` pools); principal shares
  pro-rata by amount over `principal_due`; yield shares pro-rata by amount
  over `principal_due` (not `yield_due`); residues folded per §3;
  originator remainder; collateral released in full in its own asset to
  the originator. Per-asset conservation asserted
  (`fee+penalty+principal_pool+yield_pool+remainder == repayment_input`).
  `ExecuteSettle` re-derives the repayment (`principal_due + yield_due`,
  TS `executeSettlement` semantics) and rejects any other
  redeemer-supplied input — shortfall repayments are therefore unreachable
  in v1 (math retained and unit-tested; noted as a phase decision).
- **Refund:** `recoverable` derived from datum exactly as TS
  (`same-asset collateral + max(0, funded − returned)`), pro-rata floor
  shares with residue to first row; dispute bond returns to arbitrator.
  **Deviation for conservation:** when collateral asset ≠ commitment asset,
  TS drops the collateral from payout lines; here it is returned to the
  originator in its own asset so per-asset books balance.

### Residue-edge decision (chosen: fold into a CREATED first line)

TS `computeWaterfall` drops the rounding residue when `principal_pool > 0`
but every principal share floors to 0 — no principal line is emitted, so
`conservation.difference ≠ 0`. The validator instead folds the residue
into a **created first line** (first reservation's effective line), which
coincides with TS behavior whenever TS emits a line, and keeps per-asset
conservation exact in the edge case. The yield branch already created a
residual line in TS; both branches now use the same rule
(`lines_from_shares` in `lib/protocol.ak`). Covered by
`waterfall_residue_edge_created_first_line`.

### Phase scope (deliberately deferred, per IMPLEMENTATION-PLAN)

Reservations are embedded in the datum (separate reservation UTxOs =
Phase 4); pool policy caps not enforced (`pool_id` carried — Phase 5);
payouts are direct asserted outputs (claim validator = Phase 6 scaling);
oracle/arbitrator authorization is by datum key signature, not a
reference-input attestation UTxO, and config is datum fields, not a
Settings UTxO (Phase 7). TS's `prepareSettlement` attestation precondition
is represented by the oracle signature requirement.

## 3. Tests — `aiken check` (36 checks, 0 errors, 0 warnings)

Tail (verbatim):

```
      Summary 36 checks, 0 errors, 0 warnings
```

Breakdown: **commitment module 31** (8 positive handler tests incl. the
full publish→fund→complete→prepare→execute→settled lifecycle, the late
penalty path, expire-unfunded, and a 4-step maturity-default→dispute→
recovery→refund chain; **18 adversarial `fail` tests**: wrong signer ×3
(publish/fund/execute), collateral short by 1 lovelace, publish after
window opens, fund beyond target, fund exact-target via wrong redeemer,
fund outside window, fund overspend by 1 lovelace (conservation break),
prepare before funded, execute before prepare, execute with zero nonce,
execute missing a yield payout, execute with wrong repayment input,
duplicate-settle replay on `Settled`, refund from wrong state, dispute
from `Published`, expire before deadline; **5 pure-math tests**: residue
edge, fee/penalty-on-original-input, overpay remainder, yield shortfall/
residue, refund-split residue-to-first) + **giftcard module 5** (sample,
unchanged).

Two implementation bugs were caught by these tests and fixed during the
phase: `take_payout` dropped outputs preceding the matched one (fee line
lost), and the RaiseDispute branch had a redundant asset-quantity clause
that failed for ADA. Tests use `system_start_ms=0, slot_length_ms=1000`
(test-only genesis conversion).

## 4. Build / blueprint

`just build` at scaffold root: **PASS** (exit 0), on-chain then off-chain.

```
   Generating project's blueprint (...on-chain\plutus.json)
      Summary 0 errors, 0 warnings
▶ off-chain · building · MeshJS
Bundled 6 validators from blueprint.
✓ Build complete
```

Blueprint `blueprint/plutus.json` (CIP-57, Plutus v3): **6 validators**
(was 4): `commitment.commitment.spend`, `commitment.commitment.else`,
`giftcard.gift_card.mint`, `giftcard.gift_card.else`,
`giftcard.redeem.spend`, `giftcard.redeem.else` (57,833 bytes).
`just test-off-chain`: **2 passed, 1 skipped** — off-chain builds and tests
against the new blueprint without modification (inspected only; MeshJS
builders for RHESTRA are a later phase).

## 5. Giftcard sample: KEPT, with justification

The generated `giftcard.ak` sample is retained compiling alongside the new
validator. Reason: `off-chain/src/contract.ts`, `cli.ts` and
`contract.test.ts` hard-reference the gift-card validators by name;
removing it would break the off-chain worker's surface, and restructuring
off-chain in this phase was out of scope. Removal should ride along with
the MeshJS-builder rewiring phase. It carries no RHESTRA protocol logic.

## 6. Devnet attempt (honest result: NOT run)

Windows host: `yaci-devkit` refuses win32 (scaffold report B2) and no
Windows Docker. Inside WSL (`wsl -u vader`): Docker CLI 29.7.2 present,
Node v24 present, but **the daemon is not running and cannot be started
non-interactively**: `sudo service docker start` → "sudo: interactive
authentication is required". As root, `dockerd` starts then immediately
shuts down: `error creating default "bridge" network … (docker0):
conflicts with network … (docker0): networks have same bridge name` —
and still fails after `ip link delete docker0` within a session (bridge
recreated by WSL networking; daemons also do not persist across `wsl`
invocations). A full e2e would have needed a single long-lived root WSL
session (dockerd + Linux yaci-devkit install + generated devnet test);
moreover the generated devnet test only smoke-tests the giftcard sample,
not this validator (no MeshJS builders exist for it yet). **No devnet e2e
was run or faked.** Next attempt belongs to the builders + Yaci phase,
ideally with systemd-enabled WSL or Docker Desktop backend enabled.

## 7. Blockers / next-phase notes

- Devnet environment (above) — needs interactive sudo or Docker Desktop.
- Preprod deployment not attempted (per assignment): needs funded wallet
  (faucet test ADA) + Demeter/Koios key decision — Activate phase.
- Production slot→POSIX parameters must come from network config
  (preview/preprod genesis), not the test values (0, 1000).
- `bound_paid`/bond economics: bond is locked in the commitment UTxO and
  returned to the arbitrator at refund; TS deducted it from org treasury
  with no return path — confirm intended disposition before mainnet.
---

## Addendum — F1/F2 fixes (2026-12-10, Phase 3.1)

**F1 — validity upper bound (root cause):** `at_or_before(slot)` compared
the tx upper bound against `posix(slot) + 1` ms, implicitly assuming
inclusive POSIX bounds. The ledger presents Plutus V3 validity ranges as
semi-open (exclusive upper at `posix(last_valid+1)`), so every funding tx
valid throughout the closes slot was rejected; Aiken tests masked it
because `interval.between` builds inclusive upper bounds.
**Helper change:** `at_or_before` now compares against
`posix(slot) + slot_length_ms` (valid throughout `slot` under both
exclusive ledger bounds and inclusive test intervals).
**New tests:** `at_or_before_exclusive_upper_bound_semantics` (helper:
exclusive upper at `posix(closes)+len` passes at_or_before(closes) and
fails at_or_before(closes−1); exclusive upper at `posix(closes)` passes
at_or_before(closes−1), fails at_or_before(closes−2)... covers slots
< closes only), `fund_in_closes_slot_exclusive_upper_ok` (handler-level:
exclusive upper at `posix(closes)+len` accepted — the exact regression),
`fail_fund_exclusive_upper_beyond_closes` (exclusive upper at
`posix(closes)+2·len` rejected).

**F2 — payout matcher double-count (root cause):** `ExecuteSettle`
collateral release and `ExecuteRefund` bond/cross-asset collateral used
independent `pays()` searches over the full output list, so one output
could satisfy both a payout line and collateral/bond when payee+amount
collided. **Fix:** both branches now consume outputs sequentially via
`take_payout` from a single pool (lines → singles → collateral for
settle; lines → cross-asset collateral → bond for refund); the now-unused
`pays` helper was deleted.
**New tests:** `fail_execute_collateral_double_count` (originator =
provider1, collateral 300M = principal line, single shared output →
reject), `fail_execute_refund_bond_double_count` (arbitrator = provider1,
bond 360M = refund line, single shared output → reject).

**Counts:** `aiken check` 36 → **41 checks, 0 errors, 0 warnings**
(commitment module 31 → 36 tests). Blueprint regenerated by scaffold
`just build`: still **6 validators**, 57,833 → **58,397 bytes**.
Off-chain suite against the new blueprint: 15 passed / 1 skipped
(unchanged baseline), with fund builders restored to
`invalidHereafter = closesSlot + 1` (no workaround remains).
