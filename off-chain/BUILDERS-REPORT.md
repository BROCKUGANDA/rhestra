# RHESTRA — MeshJS Off-chain Builders Report (Commitment Lifecycle)

Date: 2026-12-10 · Scope: `off-chain/src/commitment.ts`,
`off-chain/src/commitment-data.ts`, `off-chain/src/commitment.test.ts`
(+ this report). The on-chain contract is **frozen** this phase — no
validator/blueprint changes were made (findings F1/F2 below are reported,
not fixed). No new dependencies: everything uses the generated
`@meshsdk/core 2.0.1` (incl. its embedded `DEFAULT_*` protocol parameters
and cost models, and `core` core-cst namespace). No preprod deployment,
no submission anywhere. **No audit claimed.**

## 1. Builder inventory (`src/commitment.ts`, class `CommitmentContract`)

Follows the generated `GiftCardContract` pattern: one `TxBuilder`
(`{network, provider}`), provider seam `IFetcher & ISubmitter`, every
method returns the unsigned `BuiltTx` (`await built.sign()` /
`await built.submit()` by the caller), payer overridable per call
(wallet or `{changeAddress, utxos}` data payer).

| Builder | Transition | Signer guard | Validity (slots) |
|---|---|---|---|
| `createCommitment(datum, collateralValue)` *(creation lock, not a validator transition)* | — (initial Draft UTxO) | payer | — |
| `publishCommitment` | Draft → Published | originator | `invalidHereafter = opens` (strictly before opens) |
| `fundCommitment` | Published/PartiallyFunded → PartiallyFunded | provider (must sign) | `[opens, closes]` — see F1 |
| `completeFunding` | Published/PartiallyFunded → Funded | provider | `[opens, closes]` — see F1 |
| `prepareSettle(repaymentInput)` | Funded → Settling | oracle | — |
| `executeSettle()` | Settling → Settled (waterfall) | oracle | — |
| `expireUnfunded` | Published/PartiallyFunded → Expired | permissionless | `invalidBefore = min(closes, maturity)` |
| `maturityDefault` | Funded → Expired (freeze) | permissionless | `invalidBefore = maturity` |
| `raiseDispute` | Expired → Disputed | arbitrator | — (bond added to continuing lovelace) |
| `resolveToFulfillment` | Disputed → Settling (penalty 0) | arbitrator | — |
| `authorizeLateSettlement(penaltyBps)` | Expired → Settling | arbitrator | — |
| `authorizeRecovery` | Disputed → Recovery | arbitrator | — |
| `executeRefund` | Recovery → Refunded | permissionless | — |

Support surface:

- `resolveCommitment(idHex)` — fetches script-address UTxOs via the
  provider, decodes inline datums, returns the unique `{utxo, datum}`
  match (throws unless exactly 1). All spend builders take a
  `ResolvedCommitment` so callers/tests can skip the fetch.
- `addressOfPkh(pkhHex)` — bech32 payment-only address
  (`pubKeyAddress` + `serializeAddressObj`; note `mPubKeyAddress`
  produces the wrong Data flavour for `serializeAddressObj` in 2.0.1 —
  probed). This is exactly the validator's `from_verification_key(pkh)`
  address shape.
- Pre-build guard assertions mirror the validator (state, amounts,
  coverage integer check, window/value conservation, fee+penalty ≤
  10_000, min-lovelace ≥ 1_000_000 on every created output) and throw
  before building; the validator remains the authority on-chain.
- **Reference inputs: none used in v1** — reservations and all
  rates/keys live in the datum, read directly by the validator.
- `executeSettle`/`executeRefund` emit one distinct output per payout
  line in TS order (fee → penalty → principal → yield → collateral →
  remainder; refund lines → cross-asset collateral → bond), reusing the
  exact `computeWaterfall`/`refundLines` port in `commitment-data.ts`
  (incl. the created-first-line residue rule). Continuing outputs carry
  the exact next datum (status, `funded_amount`, `version+1`, appended
  reservation, nonce/penalty/bond fields) the validator constructs.

## 2. Datum encoding notes (`src/commitment-data.ts`)

- Field order/indexes taken from the frozen blueprint definitions
  (`protocol/CommitmentDatum` 33 fields, `protocol/Status` 0–9,
  `protocol/CommitmentRedeemer` 0–11, `protocol/ReservationInfo`) —
  verified against `blueprint/plutus.json`, not re-derived.
- Encoding via Mesh `mConStr(idx, fields)`: hex strings = bytes,
  `bigint` = int, `mConStr0/1([])` = Bool, nested `mConStr` for Status,
  JS arrays = Plutus lists. `serializeData`/`deserializeDatum` round-trip
  is unit-tested field-by-field (`toEqual`).
- Decoder realities in Mesh 2.0.1 (all probed at runtime): deserialized
  constructors carry `bigint` indexes, integers may be `bigint|string`,
  lists deserialize as `{list: [...]}` objects — the decoder narrows
  these at the boundary (`listField` uses an `in` + `Array.isArray`
  check, no unchecked cast-access).
- **Genesis parameters are part of the script identity.**
  `applyParamsToScript(code, [systemStartMs, slotLengthMs])` bakes them
  in; different values → different script hash/address (tested).
  Tests use the SDK's preview slot config
  (`SLOT_CONFIG_NETWORK.preview`: zeroTime **1666656000000**, zeroSlot 0,
  slotLength 1000) so Mesh's slot→POSIX validity conversion and the
  validator's POSIX checks agree. For preprod the SDK table gives
  zeroTime 1655769600000 with **zeroSlot 86400**, so the validator's
  `system_start_ms` (slot-0 epoch) is
  `zeroTime − zeroSlot × slotLength = 1655683200000` — **verify against
  the preprod genesis at Activate time**; passing zeroTime directly
  would shift every deadline by 86400 slots (24 h).
- Amounts are `bigint` everywhere; slots are JS numbers converted to
  `BigInt` only inside datum encoding.

## 3. Tests (`src/commitment.test.ts`, vitest, offline mock provider)

Harness: in-memory `IFetcher/ISubmitter` mock (UTxO maps +
`DEFAULT_PROTOCOL_PARAMETERS` + embedded V1/V2/V3 cost models from
`@meshsdk/core` — no new deps). Nothing is submitted. Crucially,
`TxBuilder.build()` runs Mesh's offline Scalus evaluator over the real
validator during these tests, so a passing build means the frozen
validator **accepts** the constructed transaction (modulo F1 below);
outputs are then parsed back with core-cst `deserializeTx` and checked
line-by-line (continuing datum fields, per-payee lovelace sums equal to
waterfall/refund lines, no script-address output after terminal
transitions, every payout ≥ 1_000_000 lovelace).

Evidence tail (`just test-off-chain`):

```
 ✓ src/contract.test.ts (2 tests) 24ms
 ↓ src/contract.integration.test.ts (1 test | 1 skipped)
 ✓ src/commitment.test.ts (13 tests) 1700ms
 Test Files  2 passed | 1 skipped (3)
      Tests  15 passed | 1 skipped (16)
```

13 new tests: datum round-trip, param-derived script address, resolve
by id (+ not-found), publish (continuing datum + collateral-short-by-1
rejection), fund partial (datum + `funded_amount`/conservation in
continuing lovelace), fund rejections (beyond target; exact-target via
wrong redeemer), completeFunding, executeSettle (exact waterfall sums:
fee 10_500_000, principal 300M/700M, yield 11_850_000/27_650_000,
collateral 200M), executeSettle wrong-state rejection, expireUnfunded,
executeRefund (pro-rata 360M/840M + 50M bond back), and one chain test
building prepare/maturityDefault/raiseDispute (bond lovelace check)/
resolveToFulfillment/authorizeLateSettlement/authorizeRecovery.
`just build` (tsc + blueprint bundle, 6 validators) also passes.
Giftcard baseline preserved: contract.test 2 passed, integration 1
skipped — unchanged.

## 4. Validator-change findings (on-chain frozen this phase — NOT fixed)

### F1 — `at_or_before(slot)` mishandles ledger validity intervals (affects funding window)

The validator's time helpers treat validity bounds as *inclusive*
(`at_or_before`: `entirely_before(vr, posix(slot)+1)`), which matched the
Aiken unit tests' hand-built intervals (`interval.between` has an
inclusive upper bound). The ledger, however, presents Plutus V3
validity ranges as **semi-open** (exclusive upper) POSIX intervals
derived from the slot range: a tx valid for slots `[opens, closes]`
(`invalidHereafter = closes+1`) arrives with upper bound
`posix(closes+1)` exclusive, and `posix(closes+1) ≤ posix(closes)+1`
is false → **funding in the final slot (indeed any slot) fails
evaluation** under the natural builder encoding. Proven here: offline
evaluator rejects `fundCommitment`/`completeFunding` built with
`invalidHereafter = closesSlot + 1`, accepts with `closesSlot`.

- Builder workaround shipped (commented `FINDING F1` in
  `commitment.ts`): `invalidHereafter = closesSlot`, which passes the
  frozen validator but **forfeits the final funding slot** vs TS
  semantics (`now ≤ closesAt`).
- Proposed validator fix (next on-chain phase): `at_or_before` should
  compare against `posix(slot) + slot_length_ms` (exclusive upper ≤
  that point ⟺ execution slot ≤ slot), and add an Aiken test whose
  validity interval uses an **exclusive** upper bound (as the ledger
  presents), which would have caught this. `strictly_before` and
  `at_or_after` are unaffected (exclusive upper at `posix(opens)` and
  inclusive lower behave as intended — publish/maturity paths evaluate
  green).

### F2 — Independent `pays()` checks can double-count one output (executeSettle collateral, executeRefund bond)

In `ExecuteSettle`, collateral release is asserted with a standalone
`pays(...)` search, while principal/yield lines consume distinct
outputs via the matcher. If the originator is also a provider whose
line amount equals the collateral amount, one output could satisfy
both. Same shape in `ExecuteRefund` for the bond-back payment vs a
refund line to the arbitrator. Builders mirror the validator exactly
(separate outputs are emitted), so constructed txs are correct; the
validator-side hardening (fold collateral/bond into the distinct-output
matcher) is recommended next on-chain phase. No builder change made.

### F3 — Test-harness quirk only (no builder/validator impact)

core-cst `TxOutput.datum().asInlineData().toCbor()` returns the ASCII
hex text of the datum CBOR wrapped as bytes (probed). The wire datum is
correct — the offline evaluator runs the real validator over the built
tx during `build()` and accepts it — the test harness unwraps up to two
ASCII-hex layers when asserting. Integration code parsing built txs
should prefer provider UTxO `plutusData` (the giftcard pattern) over
this accessor.

## 5. Devnet attempt (honest result: NOT run — same blocker as last phase)

Re-ran the WSL checks this phase: `wsl -u vader -- docker --version` →
Docker 29.7.2 present; `sudo -n service docker start` →
`sudo: interactive authentication is required`, daemon down. Root
`dockerd` in a single WSL session again dies immediately:
`error creating default "bridge" network … (docker0): conflicts with
network … (docker0): networks have same bridge name`. The generated
Yaci devnet e2e therefore still cannot start here (needs interactive
sudo or a Docker Desktop/systemd WSL backend). Nothing was faked; the
offline evaluator evidence above is from unit builds, not a devnet.
Also note the generated devnet test only exercises the giftcard sample —
a commitment-specific devnet e2e needs the (later-phase) decision on
running it via WSL-native tooling.

## 6. Blockers / next steps

- **F1 fix belongs to the next on-chain phase** (one helper line +
  exclusive-bound test); until then funding loses its final slot.
  F2 hardening likewise.
- Activate phase still needs: preprod genesis parameter verification
  (§2), Demeter/Koios key + faucet-funded wallet; builders are
  submission-ready but unsubmitted by design.
- `src/index.ts` still exports only the giftcard core; commitment
  builders are imported via `./commitment.js` directly. Re-export when
  the app-integration worker wires the package surface.
- Pool-policy builders (Phase 5), reservation UTxOs (Phase 4) and claim
  outputs (Phase 6) remain future work; `pool_id` is carried in datum/
  redeemer encoding already.
---

## Addendum — F1/F2 fixes landed (2026-12-10, Phase 3.1)

Both findings from §4 are now fixed on-chain; this section supersedes
the "proposed fix" wording there.

**F1 (fixed in validator):** `at_or_before` now compares the tx upper
bound against `posix(slot) + slot_length_ms` instead of `+ 1` ms,
matching the ledger's semi-open POSIX intervals (exclusive upper at
`posix(last_valid_slot + 1)`). Root cause: the old helper assumed
inclusive bounds, which Aiken's `interval.between` test intervals
satisfied but the ledger never presents. Regression tests:
`at_or_before_exclusive_upper_bound_semantics`,
`fund_in_closes_slot_exclusive_upper_ok`,
`fail_fund_exclusive_upper_beyond_closes` (exclusive upper at exactly
`posix(closes)+slot_length` passes; at `posix(closes)` the interval
covers only slots < closes).
**Builder change:** `fundCommitment`/`completeFunding` now set
`invalidHereafter = closesSlot + 1` (slot form; ledger-equivalent to
POSIX upper `posix(closes)+slot_length_ms`), restoring TS semantics —
**no F1 workaround remains** in the builders.

**F2 (fixed in validator):** `ExecuteSettle` collateral release and
`ExecuteRefund` bond/cross-asset collateral now consume outputs
sequentially via `take_payout` from the same pool as the payout lines
(settle: principal → yield → fee/penalty/remainder → collateral;
refund: lines → collateral → bond), so one output cannot satisfy two
obligations. Regression tests:
`fail_execute_collateral_double_count`,
`fail_execute_refund_bond_double_count`. Builders already emitted
distinct outputs per obligation, so no builder change was needed for F2.

**Re-verification (this phase):** `aiken check` 36 → **41 checks,
0 errors, 0 warnings**; scaffold `just build` regenerates
`blueprint/plutus.json` (**6 validators, 58,397 bytes**, was 57,833);
`just test-off-chain` against the new blueprint: **15 passed / 1 skipped**
(giftcard baseline preserved; fund/complete builds now evaluate green
with `closesSlot + 1` validity under the fixed validator).

## Addendum — minimum-scale guard (2026-12-11, prevention for preprod runs 1–2 lock)

**Rule:** no commitment may enter the lifecycle (or `Settling`) with a
projected settlement line below the validator minimum
`MIN_UTXO_LOVELACE` = 1,000,000 lovelace. The validator requires one
distinct exact-amount output per positive waterfall line with lovelace
≥ 1,000,000; for ADA amount == lovelace, so dust lines can never be paid
(preprod runs 1–2 are permanently locked in `Settling` — see
`off-chain/E2E-REPORT.md` §10). Zero lines (fee/penalty/remainder = 0)
are dropped by the waterfall and remain fine.

**Placement** (`src/commitment.ts`, canonical only; scaffold mirror
skipped per director instruction): new private
`assertSettlementScale(datum, repayment, what)` recomputes
`computeWaterfall` and refuses naming every offending line
(`fee=…`, `penalty=…`, `principal[i]=…`, `yield[i]=…`, `remainder=…`,
ADA `collateral=…`) below 1,000,000. Called in:

- `createCommitment` and `publishCommitment` (projection: full repayment
  of datum reservations if present, else `targetAmount`);
- `prepareSettle` (authoritative: actual reservations at derived
  `fullRepayment`) — this is the last gate before `Settling`, catching
  yield dust since `yield_bps` is only chosen at funding time and is
  invisible to the create/publish projection with empty reservations.

**Conservative scope / residual:** arbitrator re-entries into
`Settling` (`AuthorizeLateSettlement` penalty path,
`ResolveToFulfillment`) are NOT guarded — a dust penalty/yield line
created there could still strand a commitment. Flagged for a director
decision; the normal Funded → Settling path is fully gated.

**Tests** (`src/commitment.test.ts`, 10 ADA target, 4+6 ADA
reservations, replicating the locked runs): `createCommitment refuses
run-1 dust scale (fee 100bps/yield 500bps @10 ADA)` (fee=105000),
`createCommitment refuses run-2 dust scale (fee 0/yield 1250bps @10 ADA)`
(yield 500000/750000), `publishCommitment refuses run-1 dust scale`,
`prepareSettle refuses run-2 dust scale with actual reservations`, and
passing boundary `run-3 scale passes scale guard (fee 0/yield 2500bps
@10 ADA; yields exactly 1000000/1500000)`. Re-verification:
`npx vitest run` → **20 passed / 1 skipped** (was 15/1; giftcard
integration skip preserved), `npx tsc --noEmit` clean. No validator
change; contracts remain unaudited.
