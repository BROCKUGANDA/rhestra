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
