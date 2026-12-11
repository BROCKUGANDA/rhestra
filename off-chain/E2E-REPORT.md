# RHESTRA — Preprod Full-Lifecycle E2E Report

Date: 2026-12-10 · Network: Cardano preprod (testnet only; no mainnet).
Builders under test: `src/commitment.ts` (`CommitmentContract`), MeshJS
2.0.1. **Result: NOT RUN — blocked before submission.** No transaction was
built against the live chain, signed, or submitted in this session. Nothing
below the dry-run line was faked or simulated as a substitute.

## 1. Environment mapping (names only — no values were printed)

Checked `C:/RHESTRA/.env`, `C:/RHESTRA/off-chain/.env`,
`C:/RHESTRA/rhestra/.env.local`, `C:/RHESTRA/rhestra/.env`,
`C:/Users/HP/tmp/.env`, both in-repo `.env.example` files, the process
environment, and wallet-like files under `C:/RHESTRA`. Full per-file name
list: see `DEPLOYMENT.md` §"Why blocked".

Required by `scripts/deploy-preprod.mjs` vs found:

| Required name | Found? |
|---|---|
| `KOIOS_PREPROD_KEY` (or `DEMETER_KEY`/`DEMETER_API_KEY`) | **No** — present only as an empty placeholder in `rhestra/.env.example` |
| `RHSTRA_PREPROD_MNEMONIC` (or `RHSTRA_PREPROD_WALLET_FILE`) | **No** — no wallet/mnemonic file exists in the repo tree |

Per instructions, work stopped at submission rather than inventing
credentials. The two public, credential-free steps were completed (below).

## 2. Genesis parameters

Source: Koios preprod `GET /api/v1/genesis` via `preprod.koios.rest`
(`preprod-api.koios.rest` is unreachable from this host: repeated TCP
connect timeouts, while `api.koios.rest` mainnet and example.com answer
normally — a host-specific routing failure, not a Koios outage).

Koios genesis (public): `systemstart=1654041600` s, `slotlength=1` s,
`epochlength=432000`, `networkmagic=1`.

Exported for the deploy script (see `DEPLOYMENT.md` for the full derivation
and the 19-day trap): `PREPROD_SYSTEM_START_MS=1655683200000`,
`PREPROD_SLOT_LENGTH_MS=1000`. Verified two independent ways against the
live tip (`abs_slot 141246580` @ `block_time 1796929780`, epoch 330):
Mesh `SLOT_CONFIG_NETWORK.preprod` derivation and Koios tip arithmetic both
give Shelley slot-0 epoch 1655683200 s. The validator's
`posix(slot) = system_start_ms + slot × slot_length_ms` must use this value
to agree with the POSIX validity ranges the ledger presents and Mesh
builds from slots.

## 3. Deployment dry-run

`node scripts/deploy-preprod.mjs` (blueprint sha256
`d11f269aac8a22ddbbbe21ac766bc8cd45a1e85545e4198f50e8455a2110e4cc`):
6 validators. Parameterised `commitment.commitment.spend` hash
`eb354e6c…57bb3c3` ≠ unparameterised `a66b4c2d…0579f` — parameterisation
verified. Full manifest: `DEPLOYMENT.md`.

`--submit` gate verified: refuses with exit 2 naming the two missing
credential groups; nothing sent.

## 4. Lifecycle steps (planned vs actual)

Planned run (small amounts, ~10 ADA total target; windows relative to tip
at run time: `opens = tip+600` strictly future per Publish guard,
`closes = opens+3600`, `maturity = closes+3600` approx.; provider =
second in-session wallet funded by a plain transfer from the deployer):

| Step | Builder | Tx hash | Block | Status after | Actual |
|---|---|---|---|---|---|
| 0. Fund provider wallet (transfer) | `TxBuilder` plain ADA | — | — | — | **not attempted** (no deployer wallet) |
| 1. Create commitment lock | `createCommitment` | — | — | Draft | **not attempted** |
| 2. Publish | `publishCommitment` | — | — | Published | **not attempted** |
| 3. Fund (partial) | `fundCommitment` | — | — | PartiallyFunded | **not attempted** |
| 4. Complete funding | `completeFunding` | — | — | Funded | **not attempted** |
| 5. Prepare settle (repayment = validator-derived `full_repayment`) | `prepareSettle` | — | — | Settling | **not attempted** |
| 6. Execute settle (waterfall) | `executeSettle` | — | — | Settled | **not attempted** |
| 7. Verify settled datum + payout outputs on-chain | Koios/provider query | — | — | — | **not attempted** |

Balances: pre/post **unknown** — no deployer wallet address exists in this
environment to query.

Static checks completed in lieu of a run (no submissions):

- Builder/validator time agreement re-verified after the F1 fix:
  `fundCommitment`/`completeFunding` set `invalidHereafter = closesSlot + 1`
  (`commitment.ts:346-374`), matching the fixed `at_or_before`
  (`posix(slot) + slot_length_ms`); with the genesis parameters in §2 the
  Mesh slot→POSIX conversion and the validator agree at every slot.
- Self-funding: the validator requires the provider's pkh among
  `extra_signatories` (`requireSigner(providerPkh)` in the builders) and
  the originator's for Publish; no on-chain rule forbids originator =
  provider = oracle keys. A single-wallet run is therefore
  validator-permissible as a fallback if generating a second provider
  wallet proves awkward — but the distinct-provider plan remains preferred
  because it exercises the real two-party flow.

## 5. Failures and fixes

| # | Failure | Fix / disposition |
|---|---|---|
| 1 | Owner-reported Koios key + wallet absent from every candidate `.env` (see §1) | **Blocker.** No credentials invented. Exact missing names in `DEPLOYMENT.md`. |
| 2 | `preprod-api.koios.rest` unreachable from this host (TCP timeout ×5; mainnet Koios host fine) | Queried `preprod.koios.rest` instead — same Koios API, answered in ~1 s. Note for future runs: Mesh `KoiosProvider("preprod")` targets the `preprod-api` host; if that route stays dead from this network, submissions via Koios will time out and Demeter/Blockfrost (`DEMETER_KEY`) should be used. |
| 3 | Naive genesis conversion trap: Koios `systemstart` (1654041600 s) ≠ Shelley slot-0 epoch (1655683200 s) | Derived `PREPROD_SYSTEM_START_MS=1655683200000` from Mesh slot config, cross-checked against Koios tip. Documented in `DEPLOYMENT.md`; do not "fix" this back to the raw genesis value. |

No validator logic was changed. No builder code was changed (the run never
got far enough to need a fix). No retries of any submission occurred
(nothing was submitted).

## 6. Remaining blockers / next run

1. **Credentials + funds (owner):** `KOIOS_PREPROD_KEY` (or `DEMETER_KEY`)
   and a faucet-funded preprod wallet via `RHSTRA_PREPROD_MNEMONIC` /
   `RHSTRA_PREPROD_WALLET_FILE`, ≥ ~25 ADA (3 reference-script UTxOs at
   2 ADA + fees, plus ~10 ADA lifecycle target, collateral, and fee headroom).
2. **Provider reachability:** confirm `preprod-api.koios.rest` is reachable
   from the run host, or supply a Demeter key so the deploy script's
   Blockfrost path is used.
3. **Giftcard parameterisation decision (director):** the deploy script
   ships giftcard mint/redeem raw (no `token_name`/`utxo_ref`/`policy_id`
   applied). Deploy all three purpose validators as-is, or commitment only.
4. Then: `--submit` deployment → record tx hashes/blocks in
   `DEPLOYMENT.md` → run steps 0–7 above with bounded retries (reconcile by
   tx hash before any resubmission; a timeout is not a failure).

**Unaudited disclaimer:** the Aiken validators and MeshJS builders are
unaudited. A successful preprod run would demonstrate behavior, not safety.

## 7. Update 2026-12-11 (second attempt) — precondition failed at step 0

Owner supplied one provider token in-chat (shape-only: single 44-char
token, `dmtr_` prefix + `apikey` substring, alnum/underscore; **not** a
mnemonic, **not** a `KEY=VALUE` bundle; value never printed or recorded).
Auth probes (status codes only): Koios preprod Bearer → **403**
`Unauthorized Auth Token…`; Demeter preprod Blockfrost (`project_id` /
`dmtr-api-key` / Bearer / subdomain methods, legacy and current hosts) →
**401** (403-even-keyless from the Windows host on the current host is
WAF noise). Details: `DEPLOYMENT.md` "Update 2026-12-11 (second)".

Deployer wallet re-checked (keyless Koios `address_info`,
HTTP 200 → `[]`): **0 ADA** at
`addr_test1qrcqxvd8enz2pcxuc5xlcc6cce37mt76x98c722y5v9y2976pygl6z8hqhnds700tmp46y3rpmz67qk5d2g54mzexntqmanyy6`.

| Step | Tx hash | Status |
|---|---|---|
| 0. Fund provider / deployer precondition | — | **FAILED (precondition)** — deployer 0 ADA and no authenticating provider key; nothing built against live chain, nothing submitted |
| 1–7. Create → publish → fund → complete → prepare → execute → verify | — | **not attempted** (depends on step 0 + deployment) |

Failing step: **step 0** (funding + provider auth). No builder or
validator change was made. Test-ADA spend: 0. Unblock: fund the address
above with ≥ 25 test ADA and supply a key that authenticates on preprod
(confirm Demeter port network = preprod and re-copy its key, or supply a
Koios preprod key) — see `DEPLOYMENT.md`.

## 8. Update 2026-12-11 (third attempt) — placeholder unresolved; funds now present; E2E still not run

The replacement Demeter credential was delivered to the verifying agent
only as the literal placeholder `$$SEC2$$`. Both delivery channels tried
(local Python cell; shell process env) received the placeholder text
unsubstituted, so per the assignment stop rule the attempt **stopped
before shape classification**: no length/prefix/word-count class is known
for this new credential, no auth probe was run with it, and no
preprod-vs-mainnet comparison against the Koios tip was possible. No
deploy transaction and no lifecycle transaction was built, signed, or
submitted. Test-ADA spend: 0.

Public precondition re-check (keyless, this session): Koios preprod tip
HTTP 200 (epoch 330, abs_slot 141305430, block 5516403, block_time
1796988630); deployer `address_info` HTTP 200 → **balance
10000000000 lovelace = 10,000 ADA** at
`addr_test1qrcqxvd8enz2pcxuc5xlcc6cce37mt76x98c722y5v9y2976pygl6z8hqhnds700tmp46y3rpmz67qk5d2g54mzexntqmanyy6`
(was 0 ADA in §7 — the funding precondition is now satisfied).

| Step | Tx hash | Status |
|---|---|---|
| 0. Fund provider / deployer precondition | — | **Funds PASS** (10,000 ADA); provider auth **FAILED (credential delivery)** — placeholder reached the runner unsubstituted |
| Deploy reference scripts | — | **not attempted** (gated on credential verification) |
| 1–7. Create → publish → fund → complete → prepare → execute → verify | — | **not attempted** (depends on deployment) |

Failing step: **step 0/1 boundary — credential delivery**, not chain
behavior. No builder or validator change was made. Unblock: director
re-issues the credential into the runner's actual process environment (or
a mode-600 file outside the repo), then re-run shape-only classification →
Demeter preprod probes vs the Koios tip above → deploy → steps 1–7. See
`DEPLOYMENT.md` "Update 2026-12-11 (third)".

## 9. Update 2026-12-11 (fourth attempt) — DEPLOYED; lifecycle SETTLED on preprod

Provider: Demeter preprod Blockfrost via the documented Mesh route
(key as first host label on `cardano-preprod.blockfrost-m1.dmtr.host`;
candidate A authenticated, values never printed). Deployer balance
pre-run: 10000000000 lovelace (10,000 ADA). Provider wallet generated
in-session in WSL (`~/rhestra-preprod-wallet/provider.*`, mode 600):
`addr_test1qrma26z4tz8huwglkz34gl4t5q96ff5wm2er9hw56lmjmmcq6htky6urtl32wgkglxjamapujfqcwtxev7058acqwkzqqa047c`.
Fresh provider instance per step (Demeter caches address responses up
to ~20s; a reused provider cache selected just-spent UTxOs twice during
deploy). Windows run 3: tip 141307766, opens 141308366 (+600),
closes 141311966 (+4200), maturity 141315566. Target 10 ADA, collateral
5 ADA (50% ≥ required 2000 bps), reservations 4 ADA + 6 ADA at 2500 bps
yield, settlement fee 0 bps (see failures).

| Step | Builder | Tx hash | Block | Status after |
|---|---|---|---|---|
| 0. Fund provider (20 ADA transfer) | plain `TxBuilder` | `174bb018309a944f6321706fa7bb8039d325f35f2ded35715aa876bf90e3036e` | 5516511 | provider funded |
| 1. Create | `createCommitment` | `3ed8a2f7546b0ce671ab9c4322f7fb106591d5f596481b2e60679e2d2845968f` | 5516513 | Draft |
| 2. Publish | `publishCommitment` | `ce90abac7cfd96ed42a52982dc6eaead66d8ab796d713e55eeb2c5f686d612a5` | 5516514 | Published |
| 3. Fund 4 ADA | `fundCommitment` | `4e4b4486b03125fde0c5813730ac5dff89d22ec570b3d084e7d32d5a04f5f2b2` | 5516532 | PartiallyFunded |
| 4. Complete 6 ADA | `completeFunding` | `83d9972d4d22d4e7251a2a6f44f323dfb6f9079c5e383174898ef808302c5755` | 5516535 | Funded |
| 5. Prepare settle (repayment 12500000) | `prepareSettle` | `df8c4b5cd70d15d96ef6b72393c103f565bd1f7c88dfaee35c269e2f0a027da1` | 5516536 | Settling |
| 6. Execute settle | `executeSettle` | `fad1dd0f30d1635ba6bed685020c63a68c3acfc1f9072b091417c42a78c748ff` | 5516537 | Settled (spent, no continuing UTxO) |
| 7. Verify | Koios `tx_info` | — | — | payouts below |

Step-7 verification (`tx_info fad1dd0f…`): outputs 4000000 + 6000000
(principal, to provider), 1000000 + 1500000 (yield, to provider), 5000000
(collateral return, to originator), change 9867393089 to deployer.
Script address afterwards holds only the two run-1/run-2 Settling
UTxOs (15000000 each, txs `b0122a70…`, `9a1480a8…`). Deployer balance
final: 9915906449 lovelace. Provider `resolveCommitment` after settle
correctly finds 0 UTxOs for the settled id (no continuing output by
design) — the script's status-wait timed out and reported
`E2E_FAIL timeout waiting status Settled` against an actually-settled
commitment; Koios verification above supersedes it.

Failed attempts 1–2 (each reached Settling, then stopped locally at
`executeSettle` build — verbatim builder error:
`payout: lovelace below validator minimum 1000000`; no tx submitted):

| Run | Params changed | Tx hashes (steps 1–5) | Stop |
|---|---|---|---|
| 1 | fee 100 bps, yield 500 bps | create `c5ae17e0…`, publish `f7c97172…`, fund `f2464b16…`, complete `63400474…`, prepare `b0122a70…` | fee line 105000 < 1 ADA min |
| 2 | fee 0 bps, yield 1250 bps | create `d9750a78…`, publish `7e0d3ff8…`, fund `a129a62b…`, complete `267dc77d…`, prepare `9a1480a8…` | per-reservation yield lines 500000/750000 < 1 ADA min |
| 3 | fee 0 bps, yield 2500 bps | table above | settled on-chain |

Runs 1–2 commitments remain locked in Settling at the script address
(5 ADA collateral + 10 ADA funded each). Their execute-settle payout
lines are below ledger min-UTxO, so builder and ledger both refuse;
recovering them would need a builder/validator decision (director) —
flagged, not attempted (validator changes were out of scope).

Timing (measured wall-clock of the run commands; sub-step attribution
inferred from poll logs where noted): credential write + auth probes
~1 min total (individual curls 1.5–3 s each); deploy attempts 19.5 s +
18.8 s (API-shape/min-UTxO failures, before submission), then 20.6 s to
first successful submit (block 5516429), 38 s and 32 s fresh-process
deploys (blocks 5516432/5516434); E2E runs 847 s / 754 s / 997 s. Each
E2E run is dominated by (measured) the prescribed opens+600 wait
(≈430 slots ≈ 7–8 min of tip polling, [INFERENCE] from slot deltas) and
(measured) 15 s resolve polls against Demeter's ~20 s address-cache
freshness, typically 2–6 polls per step. Local tsc compile per run
≈15–20 s (measured batch time, [INFERENCE] split); Mesh build/evaluate
time per step was not isolated ([INFERENCE] seconds each).

**Unaudited disclaimer:** validators and builders remain unaudited; a
settled preprod run demonstrates behavior, not safety.

## 10. Update 2026-12-11 (recovery attempt) — runs 1–2 PROVEN permanently locked at deployed script; nothing submitted

Scope: the two Settling commitments left by runs 1–2 (§9). Preprod only.
Method: script-address UTxOs fetched via Demeter preprod Blockfrost (Mesh
`BlockfrostProvider`, key read in-process from the mode-600 WSL key file,
never printed) and cross-checked keyless via Koios preprod
`address_utxos` (same two refs). Inline datums decoded with the existing
`decodeDatumHex` and waterfalls recomputed with `computeWaterfall`.
Candidate recovery transactions were evaluated OFFLINE ONLY (Mesh
`TxBuilder.build` with the mock provider harness from
`src/commitment.test.ts`; `submitTx` throws, nothing was signed or
submitted; test-ADA spend 0). **Result: ExecuteSettle — the only exit
from Settling — is arithmetically impossible for both commitments at the
deployed script. No recovery transaction exists. The 30 ADA (15 ADA per
commitment) is permanently locked at the deployed commitment script
address.**

### 10.1 Locked UTxOs (public chain data)

Script address `addr_test1wr4n2nnve9s4tkh2glju3n946f2q8kmrsunvjah7u4am8scv5qd6d`
(script hash `eb354e6c…57bb3c3`, params `1655683200000`/`1000` re-derived
in-session and matched). Exactly 2 UTxOs, 15,000,000 lovelace each:

| Ref | Block | Datum hash (Koios) | id | fee/penalty bps | planned repayment |
|---|---|---|---|---|---|
| `b0122a70bc06bcb2c12a896d8eef2d375324f166bb753088bdfded78da54a01a#0` | 5516477 | `9c5464dd…c3a26d2f` | `rhestra-e2e-1` (`726865737472612d6532652d31`) | 100 / 0 | 10,500,000 |
| `9a1480a879b3834de00c4d36b48daa2938aeb4d08b9f3c0349fe7e6b0ab32817#0` | 5516509 | `ab2b8d5c…861cb0df831477efa69a8205` | `rhestra-e2e-2` (`726865737472612d6532652d32`) | 0 / 0 | 11,250,000 |

Both datums: `status=Settling`, version 4, `settlementNonce=4`,
`settlementConsumed=false`, target/funded 10,000,000, collateral
5,000,000 (ADA, unreleased), returned 0, asset and collateral both ADA
(empty policy/name). Reservations: 4,000,000 + 6,000,000 at run-1
yield 500 bps / run-2 yield 1250 bps. Originator, oracle, treasury and
arbitrator key hashes are all the deployer key in both datums, so
signing was never the blocker — amounts are.

### 10.2 Line-vs-minimum table

Two independent minima bind every payout output:

- **Validator:** `take_payout` (`commitment.ak:151-172`) requires a
  DISTINCT output per line paying exactly `line.amount` of the asset to
  the payee payment address with `lovelace >= min_utxo_lovelace`
  = 1,000,000 (`commitment.ak:54`). For an ADA asset the asset quantity
  IS the output lovelace, so the rule collapses to
  `line.amount == outputLovelace >= 1,000,000`.
- **Ledger (live-verified):** datum-less ADA-only outputs to a
  payment-only address need **849,070 lovelace** on preprod (Mesh
  `coinsPerUtxoSize=4310`; 197 bytes × 4310). Verified three ways:
  mock-builder probes (`output: the output holds 750000 lovelace, less
  than the 849070 it needs`) and live-provider build-only probes
  (849,069 rejected with the same message; 849,070 accepted). The flat
  1 ADA builder guard (`MIN_UTXO_LOVELACE`, `commitment-data.ts:66`) is
  therefore stricter than the ledger, but every dust line below fails
  **both** bounds.

| Commitment | Line | Amount | ≥ ledger 849,070? | ≥ validator 1,000,000? |
|---|---|---|---|---|
| run 1 (`rhestra-e2e-1`) | fee → treasury | 105,000 | NO | NO |
| run 1 | principal[0] → provider | 4,000,000 | yes | yes |
| run 1 | principal[1] → provider | 6,000,000 | yes | yes |
| run 1 | yield[0] → provider | 158,000 | NO | NO |
| run 1 | yield[1] → provider | 237,000 | NO | NO |
| run 1 | collateral → originator | 5,000,000 | yes | yes |
| run 2 (`rhestra-e2e-2`) | principal[0] → provider | 4,000,000 | yes | yes |
| run 2 | principal[1] → provider | 6,000,000 | yes | yes |
| run 2 | yield[0] → provider | 500,000 | NO | NO |
| run 2 | yield[1] → provider | 750,000 | NO | NO |
| run 2 | collateral → originator | 5,000,000 | yes | yes |

Run-1 remainder and penalty are 0 (dropped); run-2 fee is 0. Waterfall
conservation recomputed in-session matches the validator's
`fee+penalty+pools+remainder == repayment` (`commitment.ak:443-444`).

### 10.3 Paths attempted (offline evaluator, verbatim results)

All constructions built with the real deployed script code, real datum,
real UTxO ref, oracle required signer and funded mock payer; none
submitted. Identical outcome for both commitments unless noted.

| # | Construction | Result |
|---|---|---|
| (i) | Exact distinct outputs per line (builder 1 ADA guard bypassed) | REJECTED before script eval by the ledger minimum: run 1 `output: the output holds 105000 lovelace, less than the 849070 it needs`; run 2 `output: the output holds 500000 lovelace, less than the 849070 it needs` |
| (ii) | Merged single output per payee (e.g. principal+yield summed) | REJECTED by the validator: `spend "commitment": script evaluation failed: Spend[0] failed: Error evaluated` (script `eb354e6c…57bb3c3`) — a merged output's quantity equals no single line, and `paid_lines`/`take_payout` consumes one distinct output per line (`commitment.ak:174-189, 340-400`) |
| (iii) | Dust lines padded to 1 ADA with extra payer lovelace | REJECTED by the validator: `script evaluation failed: Spend[0] failed: Error evaluated` — for ADA, padding raises `lovelace_of` above `line.amount`, breaking the exact `asset_qty == amount` assert (`commitment.ak:162`). Per-asset exactness cannot be padded away; conservation is by construction, and `repayment_input` must equal the on-chain-derived `full_repayment` (`commitment.ak:437`), so lines cannot be shrunk or restated either |
| (c) | `ExecuteRefund` from Settling | REJECTED: `script evaluation failed` — branch asserts `datum.status == Recovery` (`commitment.ak:662`) |
| (c) | `AuthorizeRecovery` from Settling | REJECTED: `script evaluation failed` — branch asserts `datum.status == Disputed` (`commitment.ak:576`) |
| (c) | `RaiseDispute` from Settling | REJECTED: `script evaluation failed` — branch asserts `datum.status == Expired` (`commitment.ak:505`) |

### 10.4 Impossibility proof and no-escape-hatch confirmation

1. Any settling transaction MUST contain, for each positive waterfall
   line, a distinct payment-address output with quantity exactly
   `line.amount` and lovelace ≥ 1,000,000 (validator) and ≥ 849,070
   (ledger). The asset is ADA, so quantity == lovelace; hence every
   positive line must itself be ≥ 1,000,000. Run 1 has three lines
   below that (105,000; 158,000; 237,000) and run 2 has two (500,000;
   750,000) — indeed below even the ledger minimum. No output shape
   escapes the conjunction: exact dust fails the ledger (i), merged
   outputs match no line (ii), padded outputs break exactness (iii).
2. `ExecuteSettle` is the ONLY redeemer reachable from `Settling`.
   Every other branch asserts a different source status
   (Publish: Draft; Fund/Complete: Published|PartiallyFunded;
   PrepareSettle: Funded; ExpireUnfunded: Published|PartiallyFunded;
   MaturityDefault: Funded; RaiseDispute/AuthorizeLateSettlement:
   Expired; ResolveToFulfillment/AuthorizeRecovery: Disputed;
   ExecuteRefund: Recovery), matching the TS `TRANSITIONS` table
   (`rhestra/src/lib/protocol/types.ts:101-200`: the sole
   `settling →` row is `ExecuteWaterfall`). There is no
   dispute/recovery/refund escape hatch from Settling in v1.
3. **Validator changes cannot unlock these UTxOs.** The funds sit at
   the deployed script address; only the exact deployed script code
   (`eb354e6c…57bb3c3`) can spend them. Editing `commitment.ak`,
   rebuilding the blueprint, or redeploying produces a DIFFERENT script
   hash/address and leaves these UTxOs untouched. Recovery would
   require the same script hash with different payout semantics —
   impossible by definition (same code ⇒ same semantics).

### 10.5 Balances (public, post-attempt; spend 0)

- Deployer base wallet: 9,915,906,449 lovelace (unchanged from §9).
- Script address: 30,000,000 lovelace (the two locked UTxOs above).
- Provider payment address: 12,500,000 lovelace (run-3 principal+yield).
- Oracle/originator payment address: 5,000,000 lovelace.

No transaction was signed or submitted in this recovery attempt
(offline builds only; live-provider probes were build-only). The
locked 30 ADA is a permanent preprod testnet loss, recorded here so
future runs size fee/yield lines ≥ 1 ADA (validator) — see §9 run 3.

**Unaudited disclaimer:** validators and builders remain unaudited; an
impossibility result over the deployed byte code is a property of that
code, not a safety certification.
