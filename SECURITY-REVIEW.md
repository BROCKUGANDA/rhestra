# RHESTRA — On-Chain Validator Security Review (internal)

Date: 2026-12-11 · Scope: `on-chain/validators/commitment.ak` (spend validator,
12 redeemers), `on-chain/lib/protocol.ak` (types + waterfall/refund math),
read against the off-chain companions `off-chain/src/commitment.ts` and the
TS engine (`rhestra/src/server/engine.ts`, `waterfall.ts`) as the semantic
reference. Prior fixes F1/F2 and the 2026-12-11 audit fixes (ExpireUnfunded
collateral return, publish invariants, yield-bps cap) were already in tree
and were re-verified, not re-litigated.

**This is an internal review, not a security audit.** It was performed by the
project's own engineering agent during a residual-risk pass. No independent
auditor has reviewed these contracts. Do not represent this document — or the
passing Aiken test suite — as an audit, certification, or assurance of funds
safety. Any deployment holding meaningful value should commission an
independent audit first.

Method: read every redeemer branch and every helper in `lib/protocol.ak`;
for each suspected defect, first wrote an Aiken test that failed against the
pre-fix validator (spend succeeded where it must not), then fixed, then
re-ran `aiken check`. Five such defects were found and fixed in this pass
(see "Bugs fixed"). Everything else below is either a verdict on the
pre-existing logic or a residual risk that was deliberately not changed.

## Bugs fixed in this pass (each demonstrated by a failing-then-passing test)

| # | Sev | Defect | Demonstrating test (Aiken) | Fix |
|---|-----|--------|----------------------------|-----|
| 1 | High | A collateral token distinct from both ADA and the commitment asset was not pinned in continuing outputs. The permissionless `MaturityDefault` (and any provider-signed fund tx assembled by a third party) could move it to an attacker output while satisfying every check. | `fail_maturity_default_collateral_token_drained` | New `collateral_preserved(cont, datum, in_out)` helper asserted in all 9 continuing-output branches (exempting ADA collateral, covered by lovelace equality, and collateral == commitment asset, covered by the asset-qty check). Honest builders already carry the full UTxO value forward (`valueOfUtxo`), so no builder change needed here. |
| 2 | High | `PublishCommitment` checked `collateral_amount`/coverage against **datum fields only** — an originator could publish a datum claiming collateral that was never locked in the UTxO. Providers fund against the datum; at settlement the promised collateral return would have to be supplied by whoever submits the settle tx, i.e. settlement becomes impossible / the collateral is vapor. | `fail_publish_collateral_not_locked` | Publish now asserts the spent UTxO actually holds ≥ `collateral_amount` of the collateral asset (lovelace for ADA, token qty otherwise). |
| 3 | Medium | The dispute bond was unaccounted on the settle path. After `RaiseDispute → ResolveToFulfillment`, bond lovelace stays in the UTxO, but `ExecuteSettle` never asserted its return — the oracle submitting the settle tx could pocket it as unrestricted change (same leftover-value class as the earlier F1/F2 fixes). | `fail_execute_settle_bond_pocketed` (+ positive `execute_settle_bond_returned_ok`) | `ExecuteSettle` now consumes a distinct bond output to `arbitrator_pkh` from the remaining output pool after fee/penalty/principal/yield/remainder/collateral. Builder companion: `off-chain/src/commitment.ts` `executeSettle` emits the bond output when `bondPaid`. |
| 4 | Medium | A draft datum could smuggle `bond_paid: True` and/or a nonzero `penalty_bps` through publish (only the fee bps was bounded). Smuggled `bond_paid` produces an arbitrator bond windfall on `ExecuteRefund`; smuggled `penalty_bps` silently applies a penalty on the *normal* funded settle path (`PrepareSettle` does not reset it), which TS only ever applies via arbitrator late-settlement. | `fail_publish_with_bond_paid_and_penalty_smuggled` | Publish asserts `!bond_paid` and `penalty_bps == 0`. |
| 5 | Medium | A draft datum could smuggle `collateral_released: True` with posted collateral. No redeemer ever sets the flag, but every terminal branch skips the collateral return when it is set — the locked token would be stranded in the spent UTxO and pocketable by the submitter. | `fail_publish_with_collateral_released_smuggled` | Publish asserts `collateral_amount == 0 \|\| !collateral_released`. |

Result after fixes: `aiken check` → **51 checks, 0 errors, 0 warnings**
(45 pre-existing + 6 new). `aiken build` regenerated `blueprint/plutus.json`
and `off-chain` tests pass (20 passed, 1 skipped).

**Blueprint / redeploy:** the validator bytecode changed, so the CIP-57
script hash changed — commitment spend validator (unparameterised) is now
`694efdf82cf04a37cd65d4d2c8da6e23a3a634c94c0e190c3aad86b5…`. **Update
(same day):** the fixed validator has since been redeployed to preprod
(parameterised script hash
`1c7667372a27c2ccf0b12e7a5811ecffb6a929f06c061c39364a8ff3`, ref tx
`9d6102ef…85c3`, block 5517117 — see `DEPLOYMENT.md` seventh update). The
previously deployed `96572ca5…` script (superseded-pre-security-fixes) and
`eb354e6c…` (superseded-vulnerable) no longer receive new commitments, but
existing locked UTxOs under those scripts remain governed by their old
bytecode regardless.

## Per-redeemer verdicts

Signer = `signed(tx, pkh)` against `tx.extra_signatories`. "Continuing" =
the unique script-address output whose inline datum must equal the expected
datum built as `..datum` + explicit field changes (`expect_continuing`).

| Redeemer | Actor / signer | State guard | Validity window | Conservation & value checks | Verdict |
|----------|---------------|-------------|-----------------|-----------------------------|---------|
| `PublishCommitment` | originator | `Draft` | strictly before `opens_slot` | asset qty + lovelace unchanged; target > 0; funded/returned = 0, reservations empty; coverage by integer cross-multiplication; evidence non-empty; opens < closes; fee ∈ [0, 10000]; ADA min-commitment; **now also:** collateral actually locked ≥ claimed, `!bond_paid`, `penalty_bps == 0`, `!collateral_released` (unless 0), distinct collateral token preserved | **Pass (after fixes #2, #4, #5)** |
| `FundCommitment` | provider (redeemer `provider_pkh` must sign) | `Published`/`PartiallyFunded` | `at_or_after opens`, `at_or_before closes` (F1 semi-open semantics) | amount > 0; yield_bps ∈ [0, 50000]; funded_after < target (strict); asset qty += amount exactly; lovelace ≥ in; reservation appended in datum; distinct collateral preserved | **Pass** |
| `CompleteFunding` | provider (as above) | `Published`/`PartiallyFunded` | same window | same, with funded_after == target exactly | **Pass** |
| `PrepareSettle` | oracle (`datum.oracle_pkh`) | `Funded` | none (state-guarded) | asset + lovelace unchanged; `repayment_input > 0`; sets nonce = version+1, `settlement_consumed = False`, records planned repayment | **Pass** (note: planned value is informational — `ExecuteSettle` re-derives and requires equality, so a bogus planned input cannot steer payouts) |
| `ExecuteSettle` | oracle | `Settling`, nonce > 0, not consumed | none | `repayment_input == full_repayment(reservations)` re-derived on-chain; fee+penalty ≤ 10000, both ≥ 0; every waterfall line + fee + penalty + remainder + collateral return + **bond return (fix #3)** consumes a *distinct* output sequentially (`take_payout` pool); `no_continuing`; internal identity fee+penalty+pools+remainder == input | **Pass (after fix #3)** |
| `ExpireUnfunded` | permissionless (by design, mirrors TS `protocol` actor) | `Published`/`PartiallyFunded` | `at_or_after closes` **or** `at_or_after maturity` | per-reservation refunds consume distinct outputs sequentially, then collateral returns to originator from the remaining pool (2026-12-11 F1 fix, re-verified); `no_continuing` | **Pass** — residual: only the *accounted* assets (commitment asset, collateral asset, lovelace payouts) are pinned; any unrelated token a user loads into the UTxO is not the validator's business and builders must not do so |
| `MaturityDefault` | permissionless (freeze only) | `Funded` | `at_or_after maturity_slot` | asset + lovelace unchanged; distinct collateral token preserved (fix #1) | **Pass (after fix #1)** — permissionless triggering is harmless: it is the state the commitment enters at maturity anyway and moves no value |
| `RaiseDispute` | arbitrator | `Expired` | none | `dispute_bond > 0`; lovelace += bond exactly; token-asset qty unchanged when asset ≠ ADA; distinct collateral preserved | **Pass** |
| `ResolveToFulfillment` | arbitrator | `Disputed` | none | asset + lovelace unchanged (bond stays locked, returned later at settle per fix #3); nonce = version+1, consumed reset, `penalty_bps := 0` | **Pass** |
| `AuthorizeLateSettlement` | arbitrator | `Expired` | none (no upper deadline — arbitrator discretion, mirrors TS) | `penalty_bps ≥ 0`, fee+penalty ≤ 10000 (fee ≥ 0 is invariant from publish); asset + lovelace unchanged; nonce fresh | **Pass** |
| `AuthorizeRecovery` | arbitrator | `Disputed` | none | asset + lovelace unchanged; distinct collateral preserved | **Pass** |
| `ExecuteRefund` | permissionless (payouts fully pinned) | `Recovery` | none | recoverable derived on-chain (same-asset collateral + funded − returned outstanding; cross-asset collateral returned separately to originator); refund lines + cross-asset collateral + bond-to-arbitrator consume outputs sequentially (F2 fix, re-verified); `no_continuing` | **Pass** — see residual on `returned_amount` semantics below |

Any other redeemer (including the `else` fallback) fails unconditionally.
The spend validator requires an inline datum (`expect Some(datum_opt)`), and
`datum_is` only accepts `InlineDatum` for continuing outputs — a datum-hash
or no-datum continuing output can never satisfy `expect_continuing`.

## Cross-cutting checks

- **Datum substitution:** every continuing branch pins the *entire* datum
  (`..datum` spread + explicit fields, `version + 1`), so no field can be
  quietly rewritten mid-lifecycle: role keys, asset ids, target, fee bps,
  collateral terms, windows and reservations list are either carried
  verbatim or changed exactly as the branch specifies. The one exception to
  "entire" is uniqueness — see residuals.
- **Replay:** `version` increments on every continuing transition;
  settlement nonce is set to `version + 1` at prepare/resolve/late and
  `ExecuteSettle` requires nonce > 0, `!settlement_consumed`, and consumes
  the UTxO with no successor (`no_continuing`). Replaying a settle tx would
  need to spend the same input twice, which the ledger forbids. Status
  guards block re-entering spent transitions.
- **Integer overflow:** Aiken `Int` is arbitrary-precision; Plutus
  implementations bound values by budget/memory, they do not wrap. All bps
  multiplications (`bps_of`, pro-rata shares, coverage cross-multiplication)
  therefore cannot silently overflow — worst case an absurd input fails
  budget, which is a liveness issue for that tx only. Inputs are also
  bounded where it matters: fee/penalty ≤ 10000 (publish + execute),
  yield_bps ≤ 50000 (fund branches), amounts bounded by target/locked
  value. `collateral_required_bps` has no upper bound at publish, but an
  inflated value only makes its own coverage check harder to pass.
  `lib/protocol.ak` truncating division equals floor for the non-negative
  quantities the validator guarantees before calling `compute_waterfall`
  (negative fee/penalty/reservation amounts would break the identity
  checks; reservation amounts are only ever appended with `amount > 0`).
- **Validity windows:** slot→POSIX conversion uses the validator parameters
  (`system_start_ms`, `slot_length_ms`) baked in at deployment — deploying
  with wrong network parameters would shift every window; verify params
  against the target network at redeploy time. The F1 semi-open interval
  semantics (`at_or_before` = entirely within `slot`, exclusive upper bound
  at next slot) have dedicated boundary tests, re-verified passing.
  Prepare/execute/dispute/resolve/late/recovery/refund intentionally carry
  no time constraint beyond state (mirrors TS engine).
- **Min-UTxO:** payout outputs must carry ≥ 1 ADA lovelace
  (`min_utxo_lovelace`, a validator constant); on a real network the ledger
  additionally enforces protocol min-UTxO on every output. Continuing
  outputs inherit lovelace ≥/== the input per branch. No dust-output path
  was found that could strand accounted value below the floor.
- **Collateral paths:** locked-amount verified at publish (fix #2),
  preserved through every continuing transition (fix #1), returned to the
  originator on settle, expire-unfunded, and cross-asset refund; counted
  in `recoverable` when same-asset on refund. `collateral_released` can no
  longer be smuggled in (fix #5) and no redeemer sets it, so it is
  effectively constant-false for published commitments.
- **Reference inputs:** none are used or trusted. Oracle/arbitrator trust
  is by datum key, pinned from the draft datum onward. Consequence: there
  is no on-chain governance pinning *which* keys may be oracle/arbitrator/
  treasury — the draft creator chooses them and providers must inspect the
  datum (and the actual UTxO value) before funding. Key rotation requires
  a new commitment. This matches the documented phase scope (attestation
  UTxOs are a later phase) but is a trust assumption to state plainly.

## Residual risks (not fixed here)

1. **Publish guards only bind the honest entry path.** Plutus validators
   run on spend, not on creation: anyone can pay a *directly-constructed*
   `Published` datum to the script address without ever passing
   `PublishCommitment`. Fund branches check status/window/amounts but not
   publish invariants (locked collateral, fee bounds — fee bounds rechecked
   at execute, so a bad fee bricks settlement rather than stealing).
   Funders (and the off-chain builder's users) must verify the locked
   collateral in the actual UTxO *value*, not just the datum. The builder
   carries `valueOfUtxo` forward but does not assert collateral presence
   on fund; adding that assertion to `fundCommitment` in
   `off-chain/src/commitment.ts` is recommended follow-up. Severity is
   mitigated by datum transparency, but it is the largest remaining
   structural caveat.
2. **`expect_continuing` does not assert uniqueness.** If a tx (funded by
   extra inputs) emitted two identical continuing outputs, `list.find`
   takes the first and the checks pass for it. Ledger conservation prevents
   minting value this way — the duplicate is funded by the tx builder — but
   two UTxOs at the same datum/version could confuse off-chain projection
   (double-advance). Honest builders never emit duplicates; hardening
   would count matching outputs and require exactly 1. Low severity.
3. **`returned_amount` is never incremented by any redeemer** (there is no
   partial-refund path on-chain in v1), while `ExecuteRefund` derives
   outstanding as `funded − returned`. Consistent within the validator's
   own model, but off-chain TS partial-return semantics do not carry over;
   do not reuse TS `returnedAmount` expectations for on-chain UTxOs.
4. **Permissionless branches and timing.** `ExpireUnfunded`,
   `MaturityDefault`, `ExecuteRefund` are triggerable by anyone once their
   state/time gates open. All value movements are fully pinned to datum
   payees, so this is at most a timing/griefing surface (e.g. expiring at
   the earliest eligible slot), mirroring the TS `protocol` actor by design.
5. **No validity upper bound on late settlement / dispute resolution.**
   An arbitrator key can authorize late settlement arbitrarily long after
   maturity. This is arbitrator trust, identical to the TS model; flagging
   because the TS side has the same property.
6. **Off-chain parity is by construction, not by proof.** `lib/protocol.ak`
   is a hand port of `waterfall.ts` (including the residue-edge decision to
   create a first line where TS drops the residue — objects differ exactly
   there, as documented). The TS waterfall now has its own residue fix;
   re-verify parity whenever either side changes. Fee/penalty are computed
   on the original repayment input on both sides.
7. **Giftcard validator was out of scope** for this pass (only its
   pre-existing `aiken check` tests were observed passing as part of the
   suite). No verdict is expressed on `giftcard.ak`.

## Verification performed

```
on-chain:  aiken check  → Summary 51 checks, 0 errors, 0 warnings
           (45 pre-existing + 6 new: 5 fail-tests that demonstrably failed
           pre-fix + 1 positive bond-return regression)
on-chain:  aiken build  → blueprint regenerated (new script hash above);
           subsequently redeployed to preprod (see above)
off-chain: npm test     → 20 passed | 1 skipped (builder companion updated)
```

Files changed by the fixes: `on-chain/validators/commitment.ak`,
`blueprint/plutus.json` (+ `on-chain/plutus.json`),
`off-chain/src/commitment.ts`, `off-chain/src/blueprint.generated.ts`
(rebundled by the off-chain test pretest).
