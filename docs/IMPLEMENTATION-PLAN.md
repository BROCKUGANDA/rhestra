# RHESTRA — Implementation Plan: From Simulated Chain to Live Preprod Activation

Date: **2026-12-10**. Companion to `docs/RESEARCH.md` (sources `[S#]` below
refer to that file's §9). Status: **plan only — no code was changed to
produce this document.** Until every phase gate below passes, RHESTRA must
be described exactly as AUDIT-REPORT §3 puts it: an off-chain protocol
prototype with a simulated chain. **No RHESTRA contract — and no
ContractsLibrary contract it may compose — is audited** (RESEARCH §2.2);
this plan never claims otherwise.

Phases are dependency-ordered: each phase's exit gate must pass before the
next phase's spend/effort is justified. Commands are concrete; Windows
(PowerShell) is the host OS per the audit, with POSIX equivalents noted
where they differ.

---

## 0. Decision gates (owner input required before Phase 1)

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Scaffold strategy | (a) Regenerate with cardano-init and port the Next.js app in; (b) keep current history, hand-add `on-chain/` etc. to match cardano-init layout; (c) fresh repo from cardano-init, old repo archived | **(a/c)** — only (a/c) makes the first-commit requirement true. See Phase 1. The scaffold generation itself is a sibling worker's task in a separate directory; this plan does not touch `rhestra/**`. |
| D2 | GitHub history handling | Accept `df13d40` as first commit and disclose the miss; or fresh repo whose first commit is cardano-init output | Fresh repo (D1a/c). **Never silently rewrite history** (AUDIT-REPORT §7.1). If (b) is chosen anyway, README must state the deviation. |
| D3 | Preprod data provider | Demeter Blockfrost port **or** Koios (hosted blockfrost.io is shutting down — preprod closes **2026-12-30**, RESEARCH §4.5) | Koios first (key optional, free tier, supports `plan()`-style block-height reads); Demeter as Blockfrost-compatible alternative. **Do not procure a hosted Blockfrost key.** |
| D4 | Oracle / arbitrator key custody | Single hot keys (matches TS today) vs. smart-wallet multisig (ContractsLibrary Smart Wallet) | Ship v1 on single keys held by the operator, disclosed as a trust assumption; multisig is a later hardening phase. |
| D5 | Denomination asset for v1 | ADA only vs. ADA + a minted test stablecoin policy for `tusdm` | ADA only for validator v1. `tusdm` has no real policy in-repo today (it is simulated); minting a test stablecoin is separable work. |
| D6 | GitHub repo: owner org/name, visibility | — | Owner to supply. Blocks Phase 12. |

Keys/funding the owner must supply at the marked phases: Demeter or Koios
API key (Phase 10; Koios key is optional), faucet test ADA (free, Phase 10),
GitHub credentials/repo (Phase 12), Paystack key already optional/sandbox
(unchanged). See §15 for the consolidated blocker list.

---

## Phase 0 — Baseline freeze (no behaviour change)

Purpose: pin the working state so every later phase can be diffed against it.

```powershell
git -C C:\RHESTRA status
git -C C:\RHESTRA log --oneline -3        # expect df13d40 … 6d694ab chain; no remote
cd C:\RHESTRA\rhestra
npm run build                              # expect pass (AUDIT-REPORT §5)
npm test                                   # vitest waterfall/refund/transition suite
```

Exit gate: build + tests pass from a **fresh** `.data` (AUDIT-REPORT §2:
verify scripts are state-sensitive — stop server, delete `rhestra/.data`,
restart, run one suite at a time). Record outputs; do not commit `.data`.

## Phase 1 — Scaffold regeneration decision & generation

Execute D1. Generation is performed by the scaffold workstream in a sibling
directory (not `C:\RHESTRA\rhestra\`); this phase defines what must exist
when it lands.

```powershell
# Windows install (PowerShell, one-time) [S1][S3]
powershell -ExecutionPolicy Bypass -c "irm https://github.com/input-output-hk/cardano-init/releases/latest/download/cardano-init-installer.ps1 | iex"
# …or no-install:
npx cardano-init help

# Generate the protocol monorepo (sibling dir, e.g. C:\RHESTRA-protocol) [S1][S3]
npx cardano-init --name rhestra-protocol --on-chain aiken --off-chain meshjs --devnet yaci

cardano-init doctor                        # fix anything it flags [S1]
cd C:\RHESTRA-protocol   # (path per scaffold worker)
just build                               # on-chain first → blueprint/plutus.json [S2]
just test                                # generated gift-card e2e must pass out of the box [S1]
just -f devnet/Justfile dev              # Yaci devnet up; .env filled [S2]
just -f devnet/Justfile --list           # inspect component recipes
```

Porting rules `[INFERENCE]`, to be confirmed against the sibling scaffold:

1. Next.js app keeps its own directory (either remains `rhestra/` as a
   sibling app consuming `blueprint/plutus.json` by path, or moves under the
   monorepo as `off-chain/`-adjacent `web/`). **One** convention only — do
   not maintain two app copies.
2. `rhestra/src/lib/protocol/types.ts` stays the TS-side source of truth for
   the projection; the Aiken datum/redeemer types generated from the
   blueprint become the on-chain source of truth. A round-trip test
   (TS datum ⇄ Mesh Data) is required before Phase 3 merges (Phase 8).
3. Root `justfile` recipes `frontend/build/test/start/verify` are folded
   into the generated top-level `Justfile` as app targets; the generated
   `build/test/clean` + per-role targets remain authoritative for contracts.

Exit gate: `just build && just test` pass in the generated project on this
host; Yaci devnet starts via `just -f devnet/Justfile dev`; the scaffold's
initial commit exists and is cardano-init output (feeds Phase 12).

## Phase 2 — Domain spec freeze (`spec/` before code)

Write the protocol spec into the generated `spec/` (plain Markdown, never
built) from the TS sources of truth. cardano-init explicitly intends this:
"Write the design here before implementing a change, then review the code
against it" `[S2]`.

Spec contents, each tied to a repo location:

1. **State machine**: the 14-entry `TRANSITIONS` matrix (types.ts L101–200)
   verbatim, with actor + redeemer + guard text; plus the two engine-only
   behaviours not in the matrix (fund landing exactly on target flips
   `partially_funded → funded` inside one call; `draft` is pre-lock).
2. **Datum schema** for `CommitmentDatum` (see mapping table §14 for the
   per-field TS→Aiken correspondence): ids as `ByteArray`, amounts `Int`,
   bps `Int`, category/risk/status as constructor tags, timestamps — see (4).
3. **Money-math rules R1–R10** (RESEARCH §8, waterfall): fee/penalty on
   original input; per-reservation yield floor before summing; principal
   senior to yield; pro-rata shares (code, not the "FIFO"/"largest" comments);
   residue to first line (principal) / first-or-created line (yield);
   collateral released in its own asset; remainder absorbs residue;
   per-asset conservation `Σ lines = repaymentInput + collateralReleased`.
   **Decisions to record here, before any validator code:**
   - R10 edge: `principalPool > 0` with all shares flooring to 0 — reject or
     fold into a created first line. *Recommendation: fold into a created
     first principal line so conservation always holds; fee lines are never
     residue-carriers.*
   - Refund cap: whether `computeRefundSplit` shares may exceed
     `reservation.amount` when `recoverable > Σ active.amount`.
     *Recommendation: cap each share at `amount`, redistribute residue to
     `rows[0]` only up to its cap, then to the originator as remainder —
     or simpler: keep TS semantics (uncapped) but state it. Pick one.*
   - Unused TS fields: `originationFeeBps`, `maxFundingWindowDays`,
     `params.minCollateralRatioBps`. *Recommendation: enforce
     `maxFundingWindowDays` at publish (cheap, closes a real gap), charge
     `originationFeeBps` at publish→`published` into treasury, and use
     `minCollateralRatioBps` as the publish floor when the per-commitment
     ratio is absent. Whatever is chosen, TS engine guards and validator
     must match after this phase.*
   - `penaltyBps` carrier: engine's late-settlement path never supplies it
     (RESEARCH §8) — spec: `AuthorizeLateSettlement` redeemer carries
     `penaltyBps: Int`, stored in datum at `settling`.
   - Pool accounting fix: single-counter positions (fix the double-count in
     `withdrawFromPool`, RESEARCH §8) in both TS projection and datum.
4. **Time representation**: TS uses epoch-ms; Plutus validity intervals are
   slot-based. Spec decision: **datum stores slots** (`fundingOpensSlot`,
   `fundingClosesSlot`, `maturitySlot`); Mesh builders convert ms→slot via
   provider protocol parameters at build time; TS projection keeps ms and
   converts for display. (Alternative — datum ms compared against
   POSIX-converted tx bounds — is rejected: validators only see slots.)
   `[INFERENCE]` Yaci's configurable 1s/simple epoch settings (RESEARCH §5)
   make slot-based tests fast; preprod epoch length (432000 slots) must be
   accounted for in e2e wait strategies (use short windows relative to
   *slots*, not wall-clock expectations).

Exit gate: `spec/` reviewed against types.ts/engine.ts/waterfall.ts line by
line; every guard in §14's table has an integer (cross-multiplied) form
written down. No validator code before this gate.

## Phase 3 — `commitment_validator` (first, complete lifecycle)

Build order rationale (AUDIT-REPORT §7.2): one complete lifecycle first —
publish → fund → prepare → waterfall → settled — then failure branches.
Failure branches (expire/dispute/recovery/refund) land in the same validator
file but as a second test batch, because they share the datum.

Layout `[S9][S10]`:

```text
on-chain/
  aiken.toml
  lib/rhestra/{types.ak, waterfall.ak, guards.ak}   # datum/redeemer types, R1–R10 math
  validators/commitment.ak                          # spend handler, 12 redeemer constructors
```

Toolchain + loop:

```powershell
powershell -c "irm https://windows.aiken-lang.org | iex"   # aikup [S9]
aikup
cd on-chain
aiken check        # unit + property tests [S11]
aiken build        # → blueprint/plutus.json (CIP-57) [S12][S2]
```

Validator design (datum mirrors `Commitment`, §14):

- `spend(datum, redeemer, _ref, tx)`: pattern-match redeemer constructors
  named exactly as `RedeemerName` in types.ts (`PublishCommitment`,
  `FundCommitment`, `CompleteFunding`, `PrepareSettlement`,
  `ExecuteWaterfall`, `ExpireUnfunded`, `MaturityDefault`, `RaiseDispute`,
  `ResolveToFulfillment`, `AuthorizeLateSettlement`, `AuthorizeRecovery`,
  `ExecuteRefund`).
- Actor checks = `tx.extra_signatories` contains the datum's
  `originator_pkh` / `provider_pkh` (fund: any provider key, recorded in the
  new reservation UTxO — Phase 4) / `oracle_pkh` / `arbitrator_pkh` from the
  config reference input (Phase 7; until then, validator parameters — see
  Phase 7 note on why parameters are the wrong long-term home). `protocol`
  transitions (`ExpireUnfunded`, `MaturityDefault`, `ExecuteRefund`) are
  permissionless beyond their time/state gates.
- Every transition emits exactly one continuing output at the script address
  (except `ExecuteWaterfall`/`ExecuteRefund`/`ExpireUnfunded` terminal
  branches, which consume and pay out), with `version + 1` and all guard
  fields from §14 asserted. Terminal states (`settled`, `refunded`, and
  `expired`-via-`MaturityDefault` which freezes) define their payout
  behaviour explicitly.
- Tests per transition (unit `[S11]`): happy path for each of the 14 matrix
  entries; adversarial `fail` tests for each guard (wrong signer, window
  closed, over-target fund, missing evidence hash, collateral shortfall by
  1 lovelace, double-execute waterfall, spend from wrong state). Property
  test: conservation — for random reservation sets/amounts/bps,
  `Σ waterfall lines == repaymentInput + collateralReleased` per R1–R10,
  including the R10 residue edge and zero-reservation edge.

Exit gate: `aiken check` green incl. property tests; `aiken build` produces
`blueprint/plutus.json`; gift-card example tests in the scaffold still pass
(`just test` at monorepo root).

## Phase 4 — Reservation UTxOs + threading/mint policies

Why second: `FundCommitment` cannot be honest until where a reservation
*lives* is decided. Design `[INFERENCE]` from the TS model:

- One **reservation UTxO** per funding: locked at `reservation_validator`
  (Phase 6 claimant pairing) or simply at the commitment script address with
  a reservation datum? **Recommendation:** reservation UTxOs locked at their
  own validator, datum
  `{commitment_ref, provider_pkh, provider_label_hash?, pool_ref?, amount,
  yield_bps, lock_slot, status}`; created in the same tx as
  `FundCommitment`/`CompleteFunding` (commitment validator asserts the
  output exists with `amount == redeemer amount` and datum fields matching).
  At settlement the waterfall redeemer asserts reservation inputs (as
  reference inputs or spent inputs per Phase 6 choice) — amounts/yields are
  read from chain, never trusted from the redeemer. This replaces the TS
  in-memory `Reservation[]` lookup in `computeWaterfall` inputs.
- **Threading tokens**: mint one commitment NFT (policy parameterized by the
  commitment-creation UTxO ref, the standard one-time-mint pattern `[S10]`)
  whose presence identifies the live commitment UTxO among many at the same
  script address; likewise one reservation token per reservation if
  id-addressing is needed. Record minted policy IDs in the deployment
  manifest (Phase 10). `[INFERENCE]` Without threading tokens, builders must
  disambiguate commitment UTxOs by datum hash — workable for v1 (low
  concurrency on preprod) but brittle; tokens are the scalable answer.
  Decision recorded in Phase 2 spec either way.
- `aiken check` adversarial tests: reservation output with wrong amount /
  wrong commitment ref / wrong provider must fail `FundCommitment`;
  reservation UTxO spent outside settlement/refund/expire must fail its
  validator.

Exit gate: fund flow works end-to-end on Yaci (Phase 9 harness) with
chain-resident reservations; TS `Reservation` projection rehydrates from
UTxOs (Phase 11 reader).

## Phase 5 — Pool + position validators

Datum mirrors `Pool` + `PoolPolicy` + positions (§14). One pool UTxO
(threaded by a pool NFT) holds `{deposited, reserved, deployed, returned,
policy…}`; per-provider position UTxOs hold `{provider_pkh, deposited,
withdrawn}` with the **fixed single accounting** (Phase 2 decision):
available = `deposited − withdrawn − Σ active reservations(provider, pool)`.

- `Deposit` (provider signs, pays in): asserts pool datum counters
  `deposited += amount`, position datum likewise. Permissionless.
- `Reserve` is not a separate spend: pool policy checks happen inside
  `FundCommitment` (commitment validator reads pool datum as reference
  input): category ∈ `allowedCategories`; collateral coverage ≥
  `minCollateralRatioBps` (integer form, §14); `amount ≤ deposited −
  reserved`; `amount × 10_000 ≤ deposited × maxPerCommitmentBps`;
  `categoryExposure + amount ≤ deposited × maxCategoryConcentrationBps /
  10_000` (integer form) — category exposure computed from reservation
  reference inputs the builder supplies; validator asserts their sum.
  `[INFERENCE]` Exposure-by-reference-inputs is O(reservations) script work;
  acceptable at preprod scale, revisit for mainnet (aggregator UTxO per
  category is the known scaling pattern).
- `Withdraw` (provider signs): asserts `amount ≤ available(position, pool,
  reservations)`; updates both datums; `deposited -= amount` on pool only
  (single accounting).
- Settlement/refund coupling: `ExecuteWaterfall`/`ExecuteRefund` assert pool
  datum transition (`reserved -= deployed-by-this-commitment`,
  `returned += Σ repaid+yielded` for its reservations) when pool reference
  inputs are present — mirroring engine L386–392 / L567–574.

Exit gate: deposit/fund-with-pool/withdraw/settle-with-pool journeys pass on
Yaci; adversarial tests for each policy cap (exactly-at-cap passes, cap+1
fails).

## Phase 6 — Settlement waterfall execution + claim validator

Two sub-decisions `[INFERENCE]`:

1. **Where the waterfall runs.** `ExecuteWaterfall` is a redeemer of
   `commitment_validator` (Phase 3): it consumes the commitment UTxO,
   reads reservation + config reference inputs, recomputes R1–R10 from
   chain data, and asserts every output pays its line exactly (addresses
   from reservation datums / config treasury / datum originator).
2. **How providers get paid.** Direct outputs for ≤ N reservations vs.
   **claim UTxOs**: waterfall creates one output per reservation locked at
   `claim_validator` with datum `{provider_pkh, principal, yield_amount,
   commitment_ref}`; provider later spends with own signature, no redeemer
   data needed. `[INFERENCE]` Recommend claim UTxOs from the start:
   unbounded reservation counts then cannot blow the transaction, each
   provider claims independently, and double-claim is impossible by UTxO
   consumption. Collateral-release and remainder outputs go directly to the
   originator in the waterfall tx (single known payee).
3. `PrepareSettlement`/`ResolveToFulfillment`/`AuthorizeLateSettlement`
   (→ `settling`) assert the attestation reference UTxO (Phase 7) and store
   `settlement_nonce` in datum; `ExecuteWaterfall` asserts nonce unconsumed
   (datum flag flips / commitment UTxO consumed = consumed). `penalty_bps`
   from the late redeemer is stored and applied per R2.

Tests: conservation property (Phase 3) now against full tx contexts;
shortfall case (repayment < principal+yield → principal senior, yield
partial, no remainder); penalty case; collateral-in-different-asset case;
claim double-spend impossible (second spend has no UTxO).

Exit gate: Journey C (prepare → execute → claims) passes on Yaci for
multi-provider, multi-pool commitments with conservation asserted on-chain.

## Phase 7 — Config (Settings) + registry (evidence/attestation receipts)

**Config.** Adopt the ContractsLibrary **Settings** pattern (RESEARCH §2.3):
one `ProtocolParams` UTxO (threaded by a singleton NFT/datum ref passed as
validator parameter) holding fees, minimums, bond, treasury address, and
`oracle_pkh`/`arbitrator_pkh`. Commitment/reservation/pool validators read
it as a **reference input** `[S14]`; updates go through proposal + delay
(governance multisig/DAO later — a DAO contract exists in the library as
"In progress" `[S5]`, unusable as a finished dependency today). This avoids
redeploying validators for every fee change (parameters are baked in `[S10]`).
Until this lands, phases 3–6 may take oracle/arbitrator keys + fee params as
validator **parameters** `[S17]` — with the explicit spec note that changing
them means new script addresses.

**Registry.** One registry UTxO (or per-commitment evidence datum list):
- Evidence: anchor 32-byte SHA-256 (Storage pattern `[S4]`); datum grows by
  append only, signed by originator; byte-size budget respected (hashes only,
  documents off-chain — RESEARCH §2.4). Publish guard in `PublishCommitment`
  upgrades from `evidence.length ≥ 1` (TS) to "registry datum contains ≥1
  hash for this commitment" checked via reference input.
- Attestations: datum `{subject_tag, issuer_pkh, status_tag, evidence_hash}`
  updated only by its issuer's signature; commitment validator checks the
  reference input for `repayment_authorized ∧ attested ∧ issuer == oracle`
  (replacing the TS `attestations.some(...)` scan). Dispute/recovery
  attestations follow the same shape with `arbitrator` issuer.
- Receipts: every terminal transition's tx hash is the receipt (already the
  TS `ChainTxRef` model); `[INFERENCE]` optionally mint a CIP-68-style
  receipt NFT at settlement/refund referencing the commitment — defer
  unless a consumer needs transferable receipts; UTxO-tx-hash receipts are
  sufficient for v1 audit trails.

Exit gate: changing `settlementFeeBps` in the config UTxO (through the
delay) changes waterfall outputs with **no validator redeploy**; forged
attestation reference input fails `PrepareSettlement`.

## Phase 8 — MeshJS builders + CIP-30 wiring into the existing API

Install in the off-chain app `[S13][S15]`:

```bash
npm install @meshsdk/core @meshsdk/wallet
# @meshsdk/core-cst if ContractsLibrary off-chain helpers are adopted [S5]
```

Wiring principles:

- **Server builds, browser signs.** Next.js API routes (existing
  `POST /api/commitments/[id]/actions` dispatch) gain a builder branch: on
  action POST, server constructs the unsigned tx with `TxBuilder` +
  preprod/Yaci provider and returns `{ txHex (CBOR), txHash }`;
  the browser wallet calls `signTx(txHex)` then `submitTx` (or
  `built.sign()/submit()` for headless/operator flows) `[S13][S15]`.
  `built.txHash` is known pre-signing `[S13]` — record `ChainTxRef{purpose,
  txHash, feeLovelace, blockHeight, slot, at, status:"submitted"}` at build
  time, flip to `confirmed` when the provider/adapter includes it.
- **One build per action, idempotency preserved:** retries re-`submit()` the
  same built tx, never rebuild `[S13]`; the existing idempotency-key store
  maps 1:1 (key → txHash). RBAC/session layers in the actions route stay
  exactly as-is in front of the builder.
- **Blueprint consumption:** load `blueprint/plutus.json`; use
  `SpendingBlueprint("V2", 0)` / `MintingBlueprint("V2")` with
  `paramScript(...)` / `noParamScript(...)` for hash/address/policy ID
  `[S17]`; datum/redeemer construction via Mesh `Data` constructors
  (`mConStr0` etc.) `[S14]`; `spend.plutus({utxo, script, redeemer})`,
  `output({datum:{type:"inline",…}})` for locks, `referenceInput(...)` for
  config/attestation/reservations, `guard.pubKey(...)` for actor signers
  `[S13][S14]`.
- **Provider selection by env** (never hardcoded): `RHESTRA_CHAIN_MODE=
  simulated|yaci|preprod` (Phase 11) picks `ChainSim` adapter / Yaci Store
  (`customNetwork(...)`) / Koios-or-Demeter preprod provider `[S18][S19][S20]`.
  Keys server-side only `[S18]` (rename `BF_PREPROD_KEY` →
  `RHESTRA_PROVIDER_KEY` / `KOIOS_API_KEY` / `DEMETER_*` per D3; keep
  `BF_PREPROD_KEY` accepted as a deprecated alias for one release).
- **Wallet UX**: replace mock `WalletDescriptor` list with
  `BrowserWallet.getInstalledWallets()`; `enable(id)`; reject
  `getNetworkId() !== 0` as `wrong_network` (existing TS state name);
  `signData` (CIP-8) for session binding if/when session⇄wallet binding is
  added `[S15]`. Headless `MeshWallet(networkId: 0)` only for operator/deploy
  and oracle/arbitrator attestation signing server-side `[S18]` — its
  mnemonic lives in env/secret store, never in the repo.

Per-action builder map (action → builder → redeemer): §14, right columns.

Exit gate: all 15 existing actions route names keep working against Yaci —
`simulated` mode unchanged (existing verify scripts still pass), `yaci`
mode executes real txs whose hashes land in `ChainTxRef`s.

## Phase 9 — Yaci DevKit e2e (Journeys A–D on real validators)

```bash
just -f devnet/Justfile dev        # or standalone: devkit start; create-node -o --start [S21]
# in Yaci CLI:
topup <address> <ada>              # fund originator/provider/oracle/arbitrator wallets [S21]
utxos <address>                    # verify funding
info                               # devnet params (epoch/slot length for time math)
```

- Convert `scripts/verify_protocol.mjs` journeys to e2e specs against the
  Yaci Store Blockfrost-compatible API (`http://localhost:8080/api/v1/`)
  plus provider reads, or keep the scripts as the *simulated-mode* regression
  suite and add `e2e/` MeshJS specs (TxEmulator for unit-speed script
  accept/refuse checks, Yaci for integration) `[S14][S18]`.
- Journeys: A publish (collateral + evidence + window guards), B fund
  (single + multi-provider, pool policy caps, complete-funding flip),
  C settle (prepare/attest/execute/claim, penalty late path, shortfall),
  D failure (expire-unfunded refunds, maturity-default freeze, dispute→
  recovery→refund split, double-settle attempt fails).
- Time control: with 1s blocks / short epochs `[S21]`, slot-based windows
  (Phase 2 decision) elapse in seconds; reset between suites
  (`reset` CLI) to avoid the dirty-state hazard AUDIT-REPORT §2 documents.

Exit gate: `just test` (monorepo) green with Yaci up; e2e suite runs from
clean devnet in one command; simulated-mode suites untouched and green.

## Phase 10 — Preprod deployment + manifest

Prereqs: D3 provider key (owner), faucet test ADA (owner wallet or headless
deploy wallet), Phase 9 green. **Do not use hosted blockfrost.io** (preprod
closes 2026-12-30 `[S19]`); Koios key optional `[S20]`, Demeter needs a
per-network port key `[S19]`.

```bash
# 1. Create deploy wallet (headless, mnemonic → secret store, NEVER committed) [S18]
#    or use owner browser wallet on preprod (addr_test1…, network id 0) [S18]
# 2. Faucet: docs.cardano.org/cardano-testnets/tools/faucet → preprod →
#    paste addr_test1… (+ issued faucet key if any) → wait minutes [S22]
# 3. Reference-script deploy (optional but recommended) [S14]:
#    output({ scriptRef: script }) submitted once per validator; record txHash
# 4. Lock initial UTxOs: config (Settings) UTxO + registry UTxO with inline datums [S14]
# 5. Verify: provider.fetchAddressUTxOs(scriptAddress) shows expected UTxOs [S19]
```

Manifest `deployments/preprod.json` (committed; contains **no secrets**):

```json
{
  "network": "preprod", "networkId": 0, "networkMagic": 1,
  "deployedAt": "<ISO>", "blueprintCommit": "<git sha>",
  "validators": {
    "commitment":  { "scriptHash": "…", "address": "addr_test1…", "refTxHash": "…", "refIndex": 0 },
    "reservation": { "…": "…" },
    "pool":        { "…": "…" },
    "claim":       { "…": "…" },
    "config":      { "…": "…" },
    "registry":    { "…": "…" }
  },
  "policies": { "commitmentThreading": "<policyId>", "poolThreading": "…", "configSingleton": "…" },
  "provider": { "kind": "koios|demeter-blockfrost", "keyEnv": "KOIOS_API_KEY" }
}
```

Then run one full lifecycle on preprod with small amounts (faucet ADA) and
record every tx hash in the manifest's `smokeTest` section; return unused
faucet ADA at the end `[S22]`.

Exit gate: manifest committed; script addresses hold the expected live
UTxOs; smoke lifecycle confirmed via provider reads; explorer spot-check
matches.

## Phase 11 — Live adapter flip (`simulated` → `preprod`)

Current seam: `adapter.ts` `SettlementProvider` + `SimulatedChainAdapter`;
`ChainState.mode: "simulated" | "preprod"` (types.ts) already exists;
`chain.ts` `ChainSim.snapshot()` hardcodes `mode: "simulated"`.

1. Implement `PreprodChainAdapter implements SettlementProvider`:
   - Read path: provider `fetchProtocolParameters` / block info for
     slot/block/epoch (replaces `ChainSim` clocks); `fetchAddressUTxOs` for
     script-address UTxOs; `fetchTxInfo` for `ChainTxRef` confirmation.
   - Write path: Phase 8 builders; `submit` via `BuiltTx.submit()` or
     provider `submitTx` for headless operator txs `[S13][S20]`.
2. Gate by env: `RHESTRA_CHAIN_MODE=simulated` (default, unchanged behaviour,
   existing verify scripts) | `yaci` | `preprod`. **Only** when mode is
   `preprod` does `snapshot()` return `mode: "preprod"` — never flip the
   label on config alone; flip only when reads actually come from chain
   (AUDIT-REPORT §7.4). AppShell "Simulated chain" chip follows `mode`.
3. Engine stays as off-chain builder input validation + projection; the
   validator is the authority. TS `assertTransition` remains as a fast
   pre-check with identical matrix (types.ts is shared).
4. Keep `ChainSim` for tests/dev; delete nothing until Phase 9 e2e covers
   its journeys on Yaci.

Exit gate: with `RHESTRA_CHAIN_MODE=preprod` and keys set, read endpoints
serve chain-derived slot/block/epoch/commitment states; simulated-mode
suites still pass unchanged.

## Phase 12 — Postgres + Redis projections (docker-compose)

Current state (AUDIT-REPORT §3): JSON file store (`.data/rhestra-state.json`,
atomic rename, corrupt-file backup), in-memory rate limiter and protocol
lock; root `DATABASE_URL` reserved but unread.

```yaml
# docker-compose.yml (proposed; pin versions at implementation time)
services:
  postgres:        # projection store: commitments, reservations, pools,
                   # tx refs, events — rehydratable from chain UTxOs
    image: postgres:16-alpine
    environment: { POSTGRES_DB: rhestra, POSTGRES_USER: rhestra }
    volumes: ["rhestra-pg:/var/lib/postgresql/data"]
    ports: ["5432:5432"]
  redis:           # rate-limit buckets + idempotency store + protocol lock
    image: redis:7-alpine
    ports: ["6379:6379"]
volumes: { rhestra-pg: {} }
```

```bash
docker compose up -d
DATABASE_URL=postgres://rhestra:…@localhost:5432/rhestra   # now actually read
REDIS_URL=redis://localhost:6379
```

- Store seam: implement the existing `store.ts` interface over Postgres
  (JSON adapter remains for local dev); migration = replay projection from
  JSON state, then chain-UTxO rehydration becomes the source of truth in
  `preprod` mode (Phase 11).
- Redis replaces: sliding-window rate limiter (`rate-limit.ts`), idempotency
  cache (`idempotency.ts`), and the in-process protocol lock (`lock.ts`,
  single-instance today) — all behind their current interfaces.
- Indexing: reuse Yaci Store locally / provider reads on preprod; Kupo is an
  optional cardano-init infra component `[S1][S2]` if script-address watching
  outgrows provider polling.

Exit gate: app boots on compose Postgres/Redis with fresh state; verify
suites pass; JSON-store mode still works with env unset.

## Phase 13 — GitHub repository (honest first-commit handling)

Prereq: D1/D2/D6 decisions + owner GitHub auth.

```powershell
# Option A (recommended, pairs with Phase 1 regen): publish the cardano-init
# monorepo whose FIRST commit is already generated scaffold output [S1][S2].
gh auth login
gh repo create <owner>/rhestra --public --source . --remote origin --push

# Option B (keep history): remote-add the existing repo and push as-is.
git remote add origin https://github.com/<owner>/<repo>.git
git push -u origin main
```

Rules either way:

- **Never silently rewrite history.** Option B keeps `df13d40` as first
  commit; README/AUDIT-REPORT already disclose the miss — keep that wording
  and add the cardano-init layout as a visible later commit.
- Pre-push checks: `.env` excluded (repo `.gitignore` + scaffold
  `.gitignore`), no mnemonics/keys in history (`gh` secret-scanning /
  gitleaks), `deployments/preprod.json` contains hashes/addresses only.
- Branch protection on the default branch; CI runs `just build && just test`
  (+ app `npm test` / build).

Exit gate: public remote exists; clone → `just build && just test` green;
first-commit provenance matches D2.

## 14. Validator mapping table (TS source → Aiken → MeshJS → API)

Datum conventions: amounts/bps `Int`; timestamps converted ms→slot per
Phase 2; `status`/`category`/`risk` as constructor tags in the same order
as types.ts unions; addresses stored as `{pkh, stake?}` credential pairs.
Integer guard forms below replace TS float divisions (cross-multiplied).

### 14.1 Commitment lifecycle — `commitment_validator` (spend)

| TS transition (types.ts TRANSITIONS) | Redeemer | Actor → Aiken check | Guard (integer form) | Mesh builder / API action |
|---|---|---|---|---|
| create-offchain `draft` | — (initial lock tx) | originator signs | datum written with `version=0`, collateral UTxO/output present | `output` to script addr + inline datum; (no API action; seed-time) |
| draft → published | `PublishCommitment` | originator ∈ signatories | `posted>0`; `posted×10000 ≥ requiredRatioBps×target`; ≥1 evidence hash (registry ref input, Phase 7); `opensSlot > tx.lower_bound`(strictly future); ADA: `target ≥ config.minCommitmentLovelace` | lock collateral + `spend.plutus`; API `publish` |
| published → partially_funded | `FundCommitment` | any provider signs; provider recorded in reservation datum | `opens ≤ now ≤ closes` (tx validity ⊆ window); `0<amount≤target−funded`; reservation output minted with exact amount (Phase 4); pool checks §14.2 if pooled | `spend.plutus` + reservation `output`; API `fund` |
| partially_funded → partially_funded | `FundCommitment` | same | same; new `funded<target` | API `fund` |
| partially_funded → funded | `CompleteFunding` | provider signs | same window checks; `funded+amount == target` exactly | API `fund` (builder picks redeemer by resulting total) |
| funded → settling | `PrepareSettlement` | oracle ∈ signatories | attestation ref input `repayment_authorized∧attested∧issuer=oracle`; `repayment>0` (derived, Phase 6); store `settlement_nonce`; validity valid | `referenceInput(attestation)`; API `settle_prepare` |
| settling → settled | `ExecuteWaterfall` | oracle ∈ signatories | nonce unconsumed; R1–R10 recomputed from reservation UTxOs; every output pays its line; per-asset conservation | outputs/claims asserted; API `settle_execute` |
| published/partially → expired | `ExpireUnfunded` | permissionless (`protocol`) | `now ≥ closesSlot` (or maturity, engine OR-rule); funders refunded full `amount` each in same tx | API `expire` |
| funded → expired | `MaturityDefault` | permissionless | `now ≥ maturitySlot`; **no provider payout**; continuing datum status=expired freezes withdrawals | API `expire` |
| expired → disputed | `RaiseDispute` | arbitrator ∈ signatories | dispute bond `≥ config.disputeBondLovelace` paid in; evidence hash in redeemer/datum | API `dispute` |
| disputed → settling | `ResolveToFulfillment` | arbitrator ∈ signatories | ruling attestation ref input; fresh settlement nonce | API `resolve_fulfillment` |
| expired → settling | `AuthorizeLateSettlement` | arbitrator ∈ signatories | ruling ref input; redeemer carries `penalty_bps` → stored | API `late_settlement` |
| disputed → recovery | `AuthorizeRecovery` | arbitrator ∈ signatories | ruling ref input (`recovery_ruling∧attested`) | API `recover` |
| recovery → refunded | `ExecuteRefund` | permissionless | `recoverable` per engine formula; refund split R-rules; nonce consumed | API `refund` |

`CommitmentDatum` fields ← `Commitment` (types.ts L279–318): `id, org_ref,
category, asset_tag, target, funded, returned, status, risk,
opens_slot, closes_slot, maturity_slot, beneficiary_pkh, originator_pkh,
collateral{required_bps, posted, posted_asset_tag}, fees{origination_bps,
settlement_bps, provider_yield_bps}, evidence_root/count, version,
settlement_nonce, penalty_bps, collateral_released: Bool`. Labels, graph
edges, tx history stay off-chain projection (tx hashes are the receipts).

### 14.2 Reservations, pools, claims, config, registry

| TS type | Validator | Datum (key fields) | Key checks | Mesh / API surface |
|---|---|---|---|---|
| `Reservation` (L332–346) | `reservation_validator` (spend, consumed only by waterfall/refund/expire paths) | `commitment_ref, provider_pkh, pool_ref?, amount, yield_bps, lock_slot, status_tag` | spend only with commitment tx present carrying matching commitment_ref; no standalone provider spend | created by `fund`; consumed at settle/refund/expire |
| `Pool` + `PoolPolicy` (L324–366) | `pool_validator` (spend) + position UTxOs | `deposited, reserved, deployed, returned, policy{…}, asset_tag`; position `{provider_pkh, deposited, withdrawn}` | deposit/withdraw by provider sig; reserve caps inside `FundCommitment`: amount ≤ deposited−reserved; `amount×10000 ≤ deposited×maxPerCommitmentBps`; `(exposure+amount)×10000 ≤ deposited×maxCategoryConcentrationBps`; coverage ≥ policy min; category ∈ allow-list; withdraw ≤ deposited−withdrawn−Σactive(provider,pool) | `depositToPool`/`withdrawFromPool` engine fns → builders; API pools routes |
| `WaterfallResult` lines (L372–399) | `commitment_validator` asserts; `claim_validator` guards provider payouts | claim `{provider_pkh, principal, yield_amount, commitment_ref}` | provider sig only; one-shot by consumption; amounts == waterfall lines | `ExecuteWaterfall` creates claims; provider spends own claim (new wallet action) |
| `ProtocolParams` (L427–438) | `config_validator` (Settings pattern) | `settlement_fee_bps, origination_fee_bps, min_collateral_bps, max_window_slots, min_commitment, treasury_pkh/address, dispute_bond, oracle_pkh, arbitrator_pkh, version` | updates: governance sig + timelock delay; read-only reference input everywhere else | `referenceInput(config)` in every builder |
| `EvidenceRecord`/`Attestation` (L210–233) | `registry_validator` (spend) | evidence `{commitment_ref, sha256: ByteArray(32), …}`; attestation `{subject_tag, issuer_pkh, status_tag}` | append/update only by originator/issuer sig respectively | `publishEvidence`/`authorizeRepayment` → builders; API `publish_evidence`/`attest_repayment` |
| threading tokens | minting policies ×3 (commitment, pool, config-singleton) | parameterized by creator UTxO ref `[S10]` | one-time mint; token travels with live UTxO datum | `MintingBlueprint` policy IDs → manifest `[S17]` |

### 14.3 Money-math rules the validators must replicate (R1–R10)

Condensed from RESEARCH §8 (`waterfall.ts`): (R1) fee on original input,
floor, treasury, omitted if 0; (R2) penalty likewise on original input;
(R3) `yieldDue = Σ floor(amount×yield_bps/10000)` per-reservation;
(R4) principal strictly senior to yield (`min` pools); (R5) principal
shares pro-rata `floor(amount×principalPool/principalDue)`, residue to
**first** principal line; (R6) yield shares `floor(amount×yieldPool/
principalDue)`, residue to first yield line or a created first-reservation
yield line; (R7) zero lines omitted, ranks sequential; (R8) collateral
released in full in `postedAsset` — conservation is per-asset; (R9)
originator remainder absorbs residue, omitted if 0; (R10) the
all-shares-floor-to-zero residue edge — fold into a created first line
(Phase 2 decision). Refund split: `floor(amount×recoverable/Σamount)`
over `active|defaulted`, residue to first row; cap question decided in
Phase 2. Full-repayment input is never caller-supplied:
`principal + yieldDue` recomputed on-chain.

## 15. Risks, blockers, owner inputs

| # | Item | Type | Needed by |
|---|---|---|---|
| B1 | Hosted Blockfrost preprod shutdown (2026-12-30) `[S19]` — provider decision D3 + key | **Blocker (time-critical)** | Phase 10 start; decide at Phase 0 |
| B2 | Faucet test ADA for deploy wallet (`addr_test1…`); optional faucet API key for larger allocations; return unused ADA `[S22]` | Owner action (free) | Phase 10 |
| B3 | GitHub owner org/name, visibility, auth; first-commit decision D1/D2 | **Decision** | Phase 1 (regen) / 13 |
| B4 | Provider API key: Koios (optional) or Demeter Blockfrost port (per-network key in host URL) `[S19][S20]` | Owner-supplied secret | Phase 10 |
| B5 | Oracle + arbitrator key custody (single keys v1 per D4; multisig later) | Decision + secrets | Phase 7 |
| B6 | Phase 2 spec decisions: R10 edge, refund cap, unused params enforcement, slot-vs-ms (recommendation given), pool accounting fix, threading tokens vs datum-hash addressing | Decisions (recommendations in Phase 2) | Before Phase 3 code |
| B7 | Transaction scaling: many reservations → reference-input exposure sums (Phase 5) and claim UTxOs mitigate payout scaling (Phase 6); limits to be measured on Yaci/preprod, not assumed | Risk | Phases 5–6, 9 |
| B8 | Yaci vs preprod epoch/slot arithmetic: short local epochs mask slot-window bugs; preprod windows must be slot-sized correctly (Phase 2) | Risk | Phases 2, 9–10 |
| B9 | `tusdm` has no real policy (D5: ADA-only v1) — UI/`ASSETS` must not imply a live stablecoin | Decision | Phase 3 |
| B10 | ContractsLibrary components are preview/unaudited `[S5][S6]`; adopting Settings pattern means adopting its *design*, with RHESTRA's own tests — never market either as audited | Constraint | Phases 7, 14 |
| B11 | Mainnet is out of scope for this plan: requires independent audit decision, legal review of oracle/arbitrator trust + dispute bonds, and real-asset collateral policy | Future gate | Post-Phase 13 |

**Acceptance for this plan:** RESEARCH.md cites ≥10 primary sources (it has
28); every phase above carries concrete commands and an exit gate; §14 maps
each TS transition/state in `types.ts`/`engine.ts`/`waterfall.ts` to a
validator, redeemer, integer guard, Mesh builder and API action; §15 lists
every owner-supplied key, fund and decision needed. No application code was
modified in producing these documents.