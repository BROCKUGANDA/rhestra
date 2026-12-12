# Security review register — Rhestra on-chain commitment validator

Date: 2026-12-12. Type: **internal self-review, not an independent
audit.** No funds must move on mainnet against this validator until an
independent audit closes the gates at the bottom.

## Scope reviewed

| Artifact | Lines | Notes |
|---|---|---|
| `on-chain/validators/commitment.ak` | 1,977 | Spend validator; 51 inline checks |
| `on-chain/lib/protocol.ak` | 292 | Datum/redeemer types, fee caps, time guards |
| `on-chain/lib/helpers.ak` | 30 | Small helpers |
| `rhestra/src/server/chain/*` (TS builders) | — | Publish/fund/settle orchestration, operator wallet |
| `off-chain/scripts/deploy-preprod.mjs` | — | Reference-script deployment (dry-run default) |

Out of scope for this pass: `validators/giftcard.ak` (per-instance
parameterised, not deployed), the web/API app surface beyond the chain
modules, and any already-deployed preprod UTxOs.

## Tooling evidence (2026-12-12)

- `aiken check` (aiken v1.1.24): **51 checks, 0 errors, 0 warnings** —
  compiles and passes all inline unit tests incl. negative tests
  (`fail_redeem_with_wrong_amount` etc.) with execution units in budget.
- App test suite: 161/161 vitest pass (includes lifecycle/publish
  builder unit tests with mocked providers).
- Preprod mainnet-parameterised script hashes verified by dry-run:
  preprod `1c766737…` (matches the deployed reference script),
  mainnet `e9a62b1d…` (same compiled code; runtime-applied
  `(system_start_ms, slot_length_ms)` genesis params only).
- Live preprod lifecycle (Dec 2026, repeated): publish/create-lock
  spends land reliably (5/5); activation (fund) submit via Demeter is
  flaky (see Residual risks).

## Invariants verified by reading

- **Conservation**: every spend asserts inputs = outputs + fee across
  principal, collateral, and fee/yield lines; fee `bps` caps from
  `protocol.ak` are enforced in-validator, not just in the app.
- **Datum continuity**: `expect_continuing` / `no_continuing` — each
  redeemer path (`PublishCommitment`, `FundCommitment`,
  `CompleteFunding`, `PrepareSettle`, `ExecuteSettle`,
  `ExpireUnfunded`) either continues exactly one datum at the script
  address with the expected next status or spends terminal.
- **Time validity**: `FundCommitment` lands strictly before target
  `opens_slot`; `CompleteFunding` only in `[opens_slot, closes_slot]`;
  activation `invalidHereafter = opens_slot`. `posix_of` derives only
  from the two runtime params — no hardcoded genesis in the validator.
- **Signers**: originator/provider/oracle signatures checked per
  redeemer via `signed(tx, pkh)`; payout addresses are payment-key
  addresses from datum pkhs (`take_payout`), not free-form outputs.
- **Collateral**: `collateral_preserved` pins the collateral line
  across spends; minimum-lovelace (1 ADA) guards on every positive
  waterfall line are enforced app-side (`assertSettlementScale`) and
  in-validator.
- **Token safety**: ADA-only commitments on-chain today; token
  amounts use `asset_qty` against the datum policy/name (no
  arbitrary-token acceptance in the ADA paths reviewed).

## Residual risks / known weaknesses

1. **Fund submit reliability (operational, high) — ROOT-CAUSED
   2026-12-12, fix shipped, re-verification in progress.** The
   completeFunding spend set `invalidHereafter = closesSlot + 1`
   (~30 days out); nodes refuse such txs at mempool admission with
   `TimeTranslationPastHorizon` (Demeter returns the ledger refusal
   text; the tx hash is deterministic, which is why retries produced
   identical hashes). Activation spends were unaffected (near-future
   bound), which is why they landed intermittently. Fix: cap
   `invalidHereafter` at `now + 7200` slots (2h TTL, always inside the
   horizon). Proven by direct submit of the capped tx against a live
   Published UTxO (`d5a41ac1…`, preprod block 5521901) after the
   uncapped build was refused with the PastHorizon ledger error.
   Secondary mitigations also shipped: submit-error detail surfaced
   in logs/responses, 30s on-chain reconcile poll before
   `submit_uncertain`, one rebuild+resubmit while the activation
   validity window remains. **Re-verified 2026-12-12**: full app-route
   lifecycle landed on preprod — publish `f64b52f4…` (block 5521912),
   completeFunding `19f98e16…`/`be66c5e3…` (blocks 5521938/5521975),
   prepareSettle `ab5d2a50…` + executeSettle `8f103d45…` (blocks
   5521977/5521978, repayment 25 ADA waterfall exact). Note the first
   activation submit still frequently returns `submit_uncertain`
   (Demeter slow/erroring on script submits) and completes on the
   follow-up request — idempotent resume works, but operator UX must
   surface "check again" rather than retry-blind. **Gate remains:
   3 consecutive clean lifecycles before mainnet.**
2. **Hot operator wallet (custody, high)** — server-side mnemonic
   (env/file) signs publish/fund/settle. Compromise = attacker can
   publish/fund/settle as operator (validator still constrains value
   flows to datum pkhs, but operational damage is real). Mainnet:
   move operator duties behind the multisig (Safe/Squads-equivalent
   Cardano multisig via Mesh instance once `multisig:sign` is granted)
   or a dedicated signer service; rotate the preprod wallet used for
   live tests before mainnet (it has signed many test txs).
3. **Shared-cache UTxO staleness** — Demeter caches ~20s; builders
   resolve script UTxOs immediately after submits and rely on
   resolve-with-retry. Documented failure mode; retry logic exists,
   but double-submit windows rely on the reconcile poll above.
4. **No independent audit (process, high)** — this register is a
   self-review. Aiken code is well-tested inline but has never had an
   external audit, fuzzing, or formal verification.
5. **Giftcard validator unreviewed in depth** — exclude from mainnet
   scope until reviewed.
6. **Off-chain projection is write-only** — Postgres mirrors chain
   state but the JSON store is authoritative for reads; a projection
   bug cannot steal funds (validator is source of truth on-chain)
   but can mislead UI/accounting. Reconcile before accounting use.

## Mainnet gates (all must pass before real value)

- [ ] Independent professional audit of `commitment.ak` + `giftcard.ak`
      (if shipped) with findings remediated and re-audited.
- [ ] Fund activation submit root-caused; 3 consecutive clean
      publish→fund→settle lifecycles **in the app** on preprod.
- [ ] Mainnet validator deployed (`CARDANO_NETWORK=mainnet
      --submit`, hash `e9a62b1d…`), funded mainnet operator wallet
      distinct from preprod wallet, `DEMETER_MAINNET_KEY` or Koios
      mainnet submitter verified end-to-end (incl. one script spend).
- [ ] Treasury/owner multisig holds the float; operator hot wallet
      bounds (max per-tx/per-day) enforced off-chain.
- [ ] Monitoring: submit_uncertain rate, Koios-vs-projection drift,
      expired-window locks; runbook for stuck activations.
- [ ] Backup/restore drill for the JSON store + accounts registry;
      Render persistent disk attached (state currently ephemeral
      without it).
