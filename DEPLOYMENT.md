# RHESTRA — Preprod Deployment Manifest

Status: **DEPLOYED to preprod** (2026-12-11, fourth update below). Reference-script
UTxOs for all three purpose validators are on-chain and the full commitment
lifecycle settled on-chain. These contracts remain **unaudited**.
Network: Cardano **preprod** (network id 0, network magic 1). Testnet only;
no mainnet activity. These contracts remain **unaudited**.

## Why blocked (exact missing inputs)

The deployer credentials the owner reported adding to a `.env` are **not
present in any checked location** (names only; values never read into logs):

| Location checked | Variable names present |
|---|---|
| `C:/RHESTRA/.env` | `DATABASE_URL` only |
| `C:/RHESTRA/off-chain/.env` | file does not exist |
| `C:/RHESTRA/rhestra/.env.local`, `C:/RHESTRA/rhestra/.env` | files do not exist |
| `C:/RHESTRA/off-chain/.env.example` | `DEMETER_API_KEY`, `MNEMONIC` (placeholder-length values) |
| `C:/RHESTRA/rhestra/.env.example` | `NODE_ENV`, `NEXT_PUBLIC_SITE_URL`, `SESSION_SECRET`, `PAYSTACK_SECRET_KEY`, `KOIOS_PREPROD_KEY` (empty), `RHESTRA_CHAIN_MODE` (empty), `BF_PREPROD_KEY` (empty), `RHESTRA_CONTACT_EMAIL` |
| `C:/Users/HP/tmp/.env` (workspace root) | `HR_API_KEY`, `OXLO_API_KEY`, `UPCLOUD_API_TOKEN` (unrelated services; not Cardano credentials) |
| Process environment | no `KOIOS*` / `DEMETER*` / `RHSTRA*` / `RHESTRA*` / `PREPROD*` names |
| Wallet files under `C:/RHESTRA` (excl. `node_modules`) | none (`*wallet*.json`, `*mnemonic*`: no matches) |

Missing, in the exact names `off-chain/scripts/deploy-preprod.mjs` expects:

1. `RHSTRA_PREPROD_MNEMONIC` (words) **or** `RHSTRA_PREPROD_WALLET_FILE`
   pointing at a JSON `{mnemonic:[...]}` or plain-words file — a
   faucet-funded preprod wallet. Funding amount: the script deploys one
   reference-script UTxO per validator (2 ADA output each + fees), and the
   E2E lifecycle (see `off-chain/E2E-REPORT.md`) needs roughly 10 ADA more;
   **≥ 25 ADA** recommended so retries never strand the run.
2. `KOIOS_PREPROD_KEY` **or** `DEMETER_KEY` / `DEMETER_API_KEY`.

Gate verified live: `node scripts/deploy-preprod.mjs --submit` (with genesis
params exported, no credentials) printed the manifest, then
`Refusing to submit: missing RHSTRA_PREPROD_MNEMONIC or RHSTRA_PREPROD_WALLET_FILE, KOIOS_PREPROD_KEY or DEMETER_KEY. Nothing sent.` and exited 2.

## Genesis parameters (verified, public)

Koios preprod genesis (`GET https://preprod.koios.rest/api/v1/genesis`;
note `preprod-api.koios.rest` times out from this host — TCP connect timeout
to 185.53.179.200 — while the alternate host above answers in ~1 s):

- `systemstart = 1654041600` (seconds), `slotlength = 1` (second),
  `epochlength = 432000`, `networkmagic = 1`.

⚠ **Parameter trap (resolved):** Koios `systemstart` is the Byron genesis
start, *not* the Shelley slot-0 epoch the validator needs. The validator
computes `posix(slot) = system_start_ms + slot × slot_length_ms`
(`on-chain/validators/commitment.ak`), while the ledger/Mesh builder map
slots via Mesh `SLOT_CONFIG_NETWORK.preprod` (`zeroTime 1655769600000` at
`zeroSlot 86400`, `slotLength 1000`). For all three to agree:

- `PREPROD_SYSTEM_START_MS = 1655683200000` (= zeroTime − zeroSlot×slotLength;
  2022-06-20T00:00:00Z)
- `PREPROD_SLOT_LENGTH_MS = 1000`

Cross-check against Koios preprod tip at query time: `abs_slot 141246580`,
block 5513698, epoch 330, `block_time 1796929780`. Both derivations reproduce
it exactly: 1655683200 + 141246580 = 1796929780. Passing the raw Koios
`systemstart` (1654041600000 ms) would shift every validator deadline by
1,641,600 s (19 days) and funding windows would never validate on-chain.
`BUILDERS-REPORT.md` §2 flagged the same class of error.

## Dry-run manifest (no submission)

Command: `cd C:/RHESTRA/off-chain && node scripts/deploy-preprod.mjs`
(blueprint `C:/RHESTRA/blueprint/plutus.json`, 58,397 bytes,
sha256 `d11f269aac8a22ddbbbe21ac766bc8cd45a1e85545e4198f50e8455a2110e4cc`,
Plutus v3, 6 validators). Parameterised run exported the two genesis
variables above; **`commitment.commitment.spend` hash changes** vs the
unparameterised manifest, as required:

| Validator | Purpose | Params | Script hash | Script address | Deployed? |
|---|---|---|---|---|---|
| `commitment.commitment.spend` | spend | `system_start_ms=1655683200000`, `slot_length_ms=1000` (applied) | `eb354e6cc96155daea47e5c8ccb5d25403db638726c976fee57bb3c3` | `addr_test1wr4n2nnve9s4tkh2glju3n946f2q8kmrsunvjah7u4am8scv5qd6d` | **No — blocked** |
| `commitment.commitment.else` | other (duplicate of spend code) | unparameterised | `a66b4c2dca8f525e1bf1e0f6adfad5a3816db34c832e49050de0579f` | `addr_test1wznxknpde284yhsm78s0dt066k3czmdnfjpjujg9phs908cgdxwzj` | n/a (no code) |
| `giftcard.gift_card.mint` | mint | `token_name`, `utxo_ref` (script deploys raw compiled code) | `a8df9ca1788983d8eb96b6959b28f564d2c105d76686f8a8cf23d85b` | `addr_test1wz5dl89p0zyc8k8tj6mftxeg74jd9sg96angd79geu3askc70zz9s` | **No — blocked** |
| `giftcard.gift_card.else` | other | — | `a8df9ca1788983d8eb96b6959b28f564d2c105d76686f8a8cf23d85b` | `addr_test1wz5dl89p0zyc8k8tj6mftxeg74jd9sg96angd79geu3askc70zz9s` | n/a |
| `giftcard.redeem.spend` | spend | `token_name`, `policy_id` (raw) | `384477cce29af9a843ad32ae70f4243f81eb633906eab3a100bad793` | `addr_test1wquyga7vu2d0n2zr45e2uu85yslcr6mr8yrw4vapqzad0ycae9vag` | **No — blocked** |
| `giftcard.redeem.else` | other | — | `384477cce29af9a843ad32ae70f4243f81eb633906eab3a100bad793` | same as above | n/a |

Unparameterised `commitment.commitment.spend` (for comparison):
`a66b4c2dca8f525e1bf1e0f6adfad5a3816db34c832e49050de0579f` /
`addr_test1wznxknpde284yhsm78s0dt066k3czmdnfjpjujg9phs908cgdxwzj` (9,896
compiled bytes; parameterised: 9,921 bytes).

Note: the deploy script parameterises **only** `commitment.spend`. The
giftcard entries deploy their raw compiled code (their
`token_name`/`utxo_ref`/`policy_id` parameters are not applied) — that is
scaffold-sample behavior. A director decision is needed on whether the
giftcard reference scripts should be deployed at all alongside the real
commitment validator.

## Deployment transactions

None. Expected shape once unblocked (per `deploy-preprod.mjs`):
one reference-script UTxO tx per purpose-bearing validator
(`commitment.commitment.spend`, `giftcard.gift_card.mint`,
`giftcard.redeem.spend`), 2,000,000 lovelace output each, from the
deployer wallet. Re-run this section's commands with credentials wired to
fill in tx hashes + blocks here.

## Unblock checklist (owner/director)

1. Put the Koios preprod key in any `.env` as `KOIOS_PREPROD_KEY`
   (or Demeter as `DEMETER_KEY`) — or export it in the shell.
2. Put the faucet-funded preprod wallet mnemonic as
   `RHSTRA_PREPROD_MNEMONIC` (or a wallet file + `RHSTRA_PREPROD_WALLET_FILE`).
   Never commit either file. ≥ 25 ADA recommended.
3. Re-run:
   `PREPROD_SYSTEM_START_MS=1655683200000 PREPROD_SLOT_LENGTH_MS=1000 node scripts/deploy-preprod.mjs --submit`
   from `C:/RHESTRA/off-chain`, then record hashes/blocks above and run the
   lifecycle in `off-chain/E2E-REPORT.md`.

## App server on-chain enablement (`rhestra.aiazimara.com`)

Publish/fund routes return 404 `not_found` ("not configured on this server")
until the app container has an operator wallet. On the VPS
(`infrastructure/rhestra/`):

1. `mkdir -p wallet && cp <mnemonic.txt> wallet/rhestra-mnemonic.txt && chmod 600 wallet/rhestra-mnemonic.txt`
   (mounted read-only at `/run/secrets/`; `RHSTRA_OPERATOR_WALLET_FILE` is
   already set in compose.yml).
2. Ensure `infrastructure/rhestra/.env` (compose `env_file`) contains:
   `KOIOS_PREPROD_KEY`, `DEMETER_KEY`, `RHESTRA_CHAIN_MODE=preprod`,
   `RHESTRA_TREASURY_ADDRESS` (fee recipient; defaults to operator pkh).
3. `docker compose up -d` in `infrastructure/rhestra/`, then verify:
   `curl -s -X POST https://rhestra.aiazimara.com/api/chain/publish -d '{"commitmentId":"CM-KILIFI"}'`
   must no longer answer `not_found` (next gates are session/org, then publish).

Client wallet awareness: the app probes real CIP-30 extensions
(`window.cardano.*`) on connect, reads `getNetworkId()`, and blocks with
switch guidance when it differs from the app network (preprod testnet id 0 /
mainnet id 1). dApps cannot switch a wallet's network programmatically.

### Render (actual production host for rhestra.aiazimara.com)

Render autodeploys on push to `main`. Set these env vars in
Dashboard → rhestra service → Environment (blueprint `render.yaml` declares
them as `sync: false`):

| Var | Value |
|---|---|
| `RHESTRA_CHAIN_MODE` | `preprod` (blueprint default) |
| `RHSTRA_OPERATOR_MNEMONIC` | operator wallet 24 words (secret) — **or** put the mnemonic file on the persistent disk at `/data/wallet/mnemonic.txt` (chmod 600) and set `RHSTRA_OPERATOR_WALLET_FILE=/data/wallet/mnemonic.txt` |
| `KOIOS_PREPROD_KEY` | Koios JWT (same token works for mainnet reads) |
| `DEMETER_KEY` | Demeter preprod Blockfrost port key |
| `DEMETER_MAINNET_KEY` / `KOIOS_MAINNET_KEY` | only for mainnet mode |
| `RHESTRA_TREASURY_ADDRESS` | fee recipient payment address |
| `NEXT_PUBLIC_SITE_URL` | `https://rhestra.aiazimara.com` |

Without the operator wallet vars, publish/fund/settle routes answer 404
`not_found` with this list in the message; everything else (reads, billing,
simulated Visitor demo) works. After setting vars: Manual Deploy → Deploy
latest commit, then verify the publish gate no longer returns `not_found`.
Visitor sessions stay in the simulated demo; wallet-connected member+
sessions get the real on-chain actions (network-checked CIP-30 connect).

## Update 2026-12-11 — still blocked (see `off-chain/DEPLOY-E2E-REPORT.md`)

Re-hunted credentials across `C:/RHESTRA`, home dirs, `C:/TRACEWARDEN`, and WSL
user `vader` (names only): still no `KOIOS_PREPROD_KEY`/`DEMETER*`/mnemonic
anywhere. Generated a fresh preprod wallet in WSL
(`/home/vader/rhestra-preprod-wallet/`, mode 600, outside any repo):
`addr_test1qrcqxvd8enz2pcxuc5xlcc6cce37mt76x98c722y5v9y2976pygl6z8hqhnds700tmp46y3rpmz67qk5d2g54mzexntqmanyy6`
(0 ADA). Official preprod faucet API
(`faucet.preprod.world.dev.cardano.org/send-money`) rejects keyless requests —
verbatim `FaucetWebErrorInvalidApiKey` — and the web form needs a human
reCAPTCHA solve, so funding is owner-only. Deploy gate re-verified: wallet
file parses; refusal now names only `KOIOS_PREPROD_KEY or DEMETER_KEY`.
Nothing submitted; E2E not run.

## Update 2026-12-11 (second) — owner-supplied token classified; still blocked

The owner supplied one credential token in-chat (value never recorded in
this repo, logs, or reports). Shape-only classification (metadata only):

- Single token, **44 characters**, 1 word, no whitespace / `=` / newlines;
  charset alphanumerics + underscore; carries a `dmtr_` prefix and an
  `apikey` substring → **Demeter-branded API-key shape**.
- It is **not** a mnemonic (not multi-word) and **not** a `KEY=VALUE`
  bundle (no `=` lines). Mapping attempted: provider key only — Koios
  first, then Demeter, per instructions.

Auth probes (HTTP status codes only; no values printed):

| Provider / method | Result |
|---|---|
| Koios preprod, `Authorization: Bearer <token>` (`GET /tip`, `POST /address_info`) | **403** — verbatim `Unauthorized Auth Token, Please verify your token created from https://koios.rest/Profile.html` |
| Demeter preprod Blockfrost, `project_id` / `dmtr-api-key` / Bearer / `apikey` headers | **401** on both the legacy `*.demeter.run` host and the current `*.dmtr.host` host (WSL egress; Windows host additionally gets 403 even keyless from the current host — WAF noise, not an auth signal) |
| Demeter subdomain method (`https://<key>.cardano-preprod…`) | TLS certificate hostname mismatch with default verification (underscores in the label); insecure probe also non-200 (401 legacy host) |

Conclusion: the token authenticates **neither** as a Koios preprod key
**nor** to a Demeter preprod port from this host by any documented method.
Likely owner-side causes: the Demeter port is on another network
(mainnet/preview — each port's key belongs to one network), the key was
revoked/expired, or it was copied incompletely. **Owner must clarify:**
confirm in the Demeter console that the port's network is **preprod** and
re-copy the key from that port's page, or supply a genuine
`KOIOS_PREPROD_KEY` from https://koios.rest/Profile.html. (No mainnet
endpoint was queried — preprod only.)

Provider-host note (no code change made): the installed
`@meshsdk/provider` maps `KoiosProvider("preprod", …)` to
`https://preprod.koios.rest/api/v1` (the reachable host) and also accepts
an explicit `http…` base URL as first constructor argument, so the Koios
path needs no host override. The deploy script's Demeter fallback still
points at the legacy `cardano-preprod.blockfrost-m1.demeter.run` host;
current Demeter docs use `cardano-preprod.blockfrost-m1.dmtr.host` —
update that string if the Demeter path is ever used (not changed here:
deploy is blocked on funds + auth first).

Wallet/balance (public): the generated wallet in
`/home/vader/rhestra-preprod-wallet/` (files mode 600, re-verified)
`addr_test1qrcqxvd8enz2pcxuc5xlcc6cce37mt76x98c722y5v9y2976pygl6z8hqhnds700tmp46y3rpmz67qk5d2g54mzexntqmanyy6`
was re-queried keyless via Koios preprod `POST /api/v1/address_info`
(`{"_addresses":[…]}`, HTTP 200) → `[]` = **0 ADA**. Because the supplied
secret is a provider token only (not a mnemonic), there is no second
candidate deployer address.

**Blocker is unchanged and precise:** (1) deployer balance 0 ADA (< the
~10 ADA minimum to even attempt deployment), and (2) no provider key that
the deployed script can authenticate with. Exact funding instruction:
send **≥ 25 test ADA** (3 × 2 ADA reference UTxOs + fees, ~10 ADA
lifecycle, collateral/headroom) to
`addr_test1qrcqxvd8enz2pcxuc5xlcc6cce37mt76x98c722y5v9y2976pygl6z8hqhnds700tmp46y3rpmz67qk5d2g54mzexntqmanyy6`
via https://docs.cardano.org/cardano-testnets/tools/faucet (preprod →
receive test ada → human CAPTCHA; issued faucet API key if one exists) or
a transfer from an already-funded preprod wallet. Nothing was submitted;
test-ADA spend 0.

## Update 2026-12-11 (third) — new credential placeholder unresolved; wallet now funded; still not deployed

**Result: placeholder unresolved — STOPPED before any auth probe, deploy, or
E2E.** The new Demeter credential was passed to this agent as the literal
placeholder token `$$SEC2$$`, intended to be substituted by the harness at
tool execution. It was not substituted: a shape-only check whose output is
metadata only (length/word-count/class flags, never the value) was run
twice — once via a local Python cell and once via shell Python with the
placeholder assigned to a process-only environment variable — and in both
cases the literal placeholder text reached the interpreter unchanged. Per
the assignment's own stop rule, no guess, reconstruction, or probe with a
placeholder value was attempted. **No shape class can be reported** (length,
prefix, and word count are all unknown until the real value is delivered),
no Demeter/Koios auth probe was run with this credential, and the
preprod-vs-mainnet network comparison therefore could not be performed.
No credential value (or substring) appears in this repo, its logs, or its
reports.

Director action required: re-issue the credential through a channel that
actually reaches the runner's process environment — e.g. exported by the
director in the shell that launches the deploy, or a mode-600 file outside
the repo whose path (not contents) is given to the operator — then re-run
this verification from step 1 (shape-only metadata → Demeter preprod auth
probes vs the Koios preprod tip → balance gate → deploy → E2E).

Public checks that do not need the credential (run this session):

| Check | Result |
|---|---|
| Koios preprod tip, keyless `GET https://preprod.koios.rest/api/v1/tip` | HTTP 200 — epoch 330, abs_slot 141305430, block 5516403, block_time 1796988630 (reference values only; no Demeter value to compare until the credential arrives) |
| Deployer wallet balance, keyless Koios `POST /api/v1/address_info` for `addr_test1qrcqxvd8enz2pcxuc5xlcc6cce37mt76x98c722y5v9y2976pygl6z8hqhnds700tmp46y3rpmz67qk5d2g54mzexntqmanyy6` | HTTP 200, 1 row — **balance 10000000000 lovelace = 10,000 ADA** (previously 0 ADA; the funding blocker is now resolved) |

Because step 1 (credential shape + preprod authentication) could not pass,
the conditional step-3 code change (Demeter host `demeter.run` → `dmtr.host`
in `deploy-preprod.mjs:136`) was **not** made: it is gated on a verified
preprod-authenticating key, and changing it blind would only move the
failure. The Koios route in the script is untouched. **No transaction was
submitted; test-ADA spend 0; E2E steps 0–7 not attempted** (step 0 now
passes on funds but still fails on the undelivered credential).

**Remaining blocker (sole, precise):** credential delivery. The wallet is
funded (10,000 ADA ≥ the ~10 ADA deploy gate and the ≤15 ADA E2E bound);
once the real preprod credential reaches the process environment and
authenticates against `cardano-preprod.blockfrost-m1.dmtr.host` with epoch/
slot values matching the Koios preprod tip above, the deploy command in
the unblock checklist below and the E2E lifecycle in
`off-chain/E2E-REPORT.md` can run unchanged.

## Update 2026-12-11 (fourth) — credential authenticated (candidate A); DEPLOYED; lifecycle settled

Credential handling (values never printed/recorded): candidate A (full
token) written to `/home/vader/rhestra-preprod-wallet/demeter.key` (mode
600, outside any repo); candidate B (suffix after the word "blockfrost")
tried second. **Candidate A authenticated** via the Demeter-documented
Mesh route — key as first host label,
`https://<key>.cardano-preprod.blockfrost-m1.dmtr.host/api/v0`
(Mesh `BlockfrostProvider` base-URL form sends no key header; Demeter
docs name Mesh explicitly for this pattern) — verified by fetching the
deployer UTxOs (1 UTxO, the faucet output). `project_id` and
`dmtr-api-key` header probes via curl returned 401 for both candidates,
and curl subdomain probes returned 000 (connection/TLS), while the same
subdomain route through Mesh/axios succeeds — curl-specific, not an auth
signal. Koios preprod tip at probe time: epoch 330, abs_slot 141305635,
block 5516412 (the Demeter-served UTxO set matches the Koios-funded
preprod wallet, confirming the preprod port). Deployer balance re-verified
via Koios: 10000000000 lovelace = **10,000 ADA**.

Script changes made in `off-chain/scripts/deploy-preprod.mjs` (only file
changed): Demeter host `demeter.run` → `dmtr.host` (verified pattern
above), and the stale Mesh v1 fluent builder calls (`tx.txOut…`, which
throw `tx.txOut is not a function` on Mesh 2.0.1) replaced with the v2
parts API the commitment builders already use
(`builder.build([output({…, scriptRef})], {payer})`); reference outputs
let the builder size min-UTxO (commitment script needs 43,772,360
lovelace, not 2 ADA). Koios route untouched.

Deployed reference-script UTxOs (deployer wallet, verified via Koios
`tx_info`):

| Validator | Script hash | Script address | Tx hash | Block |
|---|---|---|---|---|
| `commitment.commitment.spend` (parameterised) | `eb354e6c…57bb3c3` | `addr_test1wr4n2nnve9s4tkh2glju3n946f2q8kmrsunvjah7u4am8scv5qd6d` | `9ad58e4848369ff0ea76b80bf06f992c64f5db3358cc3726ce39874eb25b3714` | 5516429 |
| `giftcard.gift_card.mint` (raw) | `a8df9ca1…4d85b` | `addr_test1wz5dl89p0zyc8k8tj6mftxeg74jd9sg96angd79geu3askc70zz9s` | `57758023ecfc07edee3d1f5ff29a3a59b697b96ac1a057fa7738927443c4dc48` | 5516432 |
| `giftcard.redeem.spend` (raw) | `384477cc…00bad793` | `addr_test1wquyga7vu2d0n2zr45e2uu85yslcr6mr8yrw4vapqzad0ycae9vag` | `a9b155b5764c2561889c2f9e88465f616ef6d68628a8c87205ff84cbe910ca1d` | 5516434 |

Sequential deploys in one process hit Demeter's shared-cache freshness
(docs: address responses cached up to ~20s): the second build selected
the just-spent faucet UTxO and the ledger refused it; fresh-process
rebuilds succeeded. Deployer balance after all activity below:
9915906449 lovelace.

Full lifecycle E2E: **settled on-chain** — see `off-chain/E2E-REPORT.md`
§9 (run 3: create → publish → fund → complete → prepare → execute;
execute-settle tx `fad1dd0f…c748ff`, block 5516537, paying principal
4+6 ADA, yield 1+1.5 ADA, collateral return 5 ADA). Runs 1–2 reached
Settling and stopped at the builder's min-UTxO payout guard (fee/yield
lines below 1 ADA at 10 ADA scale); those two commitments (15 ADA each)
remain locked at the script address in Settling state — disclosed in
E2E-REPORT §9. No validator logic changed. Contracts remain **unaudited**.

## Update 2026-12-11 (fifth) — Settling recovery attempted; both locked commitments PROVEN unrecoverable at deployed script

Recovery of the two run-1/run-2 Settling commitments was investigated
preprod-only with offline-only evaluation (Mesh mock harness; nothing
signed/submitted, 0 ADA spent). Both UTxOs re-confirmed live at the
commitment script address (15,000,000 lovelace each):
`b0122a70…a01a#0` (block 5516477, id `rhestra-e2e-1`, planned repayment
10,500,000) and `9a1480a8…ab32817#0` (block 5516509, id `rhestra-e2e-2`,
planned repayment 11,250,000). Every positive waterfall line below
1,000,000 lovelace makes `ExecuteSettle` unsatisfiable: the validator
requires a distinct exact-amount output per line with lovelace
≥ 1,000,000 (`min_utxo_lovelace`, `commitment.ak:54,162`), and for ADA
quantity == lovelace; the live ledger minimum for these datum-less
payment outputs is 849,070 lovelace (`coinsPerUtxoSize=4310`, verified
849,069-rejected/849,070-accepted). Dust lines: run 1 fee 105,000 +
yields 158,000/237,000; run 2 yields 500,000/750,000. Exact-distinct,
merged-per-payee and padded constructions were all rejected by the
offline evaluator (ledger-minimum message for exact dust; script
evaluation failure for merged/padded), and no other redeemer leaves
`Settling` (all assert other source statuses; TS `TRANSITIONS` agrees).
Editing validator logic cannot help: only the deployed script code at
`eb354e6c…57bb3c3` can spend these UTxOs, and a changed validator is a
different script hash/address. **The 30 ADA is permanently locked on
preprod.** Deployer balance unchanged: 9,915,906,449 lovelace. Full
line table, verbatim evaluator results and proof: `off-chain/E2E-REPORT.md`
§10. Contracts remain **unaudited**.

## Update 2026-12-11 (sixth) — FIXED commitment validator redeployed (CURRENT)

The 2026-12-11 backend audit fixed a collateral-theft gap in
`ExpireUnfunded` (new `collateral_back` assertion in `commitment.ak`:
refunds + originator collateral return now consume outputs sequentially;
publish-datum invariants and a `yield_bps ≤ 50_000` cap added). The fixed
validator was redeployed to preprod from the canonical blueprint
(sha256 `5d0042f5ed9abd1c5a8ffe870cd6ac50e7b7746a38656bc2b7618391915464a6`,
identical at `blueprint/plutus.json` and `on-chain/plutus.json`;
`aiken check` 45 checks, 0 errors after deploy, no code changes).

**CURRENT (fixed) `commitment.commitment.spend`** (parameterised
`system_start_ms=1655683200000`, `slot_length_ms=1000`):

- script hash: `96572ca5e0b8b6f059e0ac6e77d7f04acaa0de10e08ff027766fb55d`
- script address: `addr_test1wzt9wt99uzutduzeuzkxua7h7p9v4gx7zrsglup8wehm2hgx2l2st`
- reference-script tx: `506881779e28944f4873f1a16d6e65a70fdf8ddce20b08583671abd29b0b6703`,
  block 5517010 (ref UTxO `50688177…6703#0`, 44,742,110 lovelace, at the
  deployer wallet; verified via Koios `tx_info` + `address_info`)
- fee 615,181 lovelace

**SUPERSEDED-VULNERABLE:** script hash
`eb354e6cc96155daea47e5c8ccb5d25403db638726c976fee57bb3c3`
(`addr_test1wr4n2nnve9s4tkh2glju3n946f2q8kmrsunvjah7u4am8scv5qd6d`, tx
`9ad58e48…3714`, block 5516429) — its `ExpireUnfunded` did not require
the collateral return. Do not deploy new commitments against it. The two
locked run-1/run-2 Settling UTxOs (30 ADA total) remain at that address
and are unaffected by this redeploy (only `eb354e6c…` bytes can spend
them; see fifth update). Its reference-script UTxO also remains at the
deployer wallet.

Giftcard purposes (code unchanged, hashes identical to first deploy):
`giftcard.gift_card.mint` `a8df9ca1…4d85b` — duplicate reference UTxO
deployed in this run, tx
`5f0b55b41cd1ac6ffc9f3cd15b549dfefab7d6043d7dcfebcba9ca3e015ed09a`,
block 5517017 (fee 186,401; ref UTxO `5f0b55b4…ed09a#0`, 2,741,160
lovelace). `giftcard.redeem.spend` `384477cc…00bad793` — duplicate
redeploy did **not** land after bounded retries: the Mesh/Demeter builder
kept selecting just-spent inputs ("All inputs are spent", stale provider
UTXO view) and the ledger rejected both attempts deterministically
(nothing submitted successfully). The original redeem reference UTxO
(tx `a9b155b5…`, block 5516434) remains valid at the same address/hash,
so nothing functional is missing.

Deployer balance: 9,915,906,449 → **9,915,104,867 lovelace**
(Δ −801,582 = 615,181 + 186,401 fees; reference-script deposits remain in
wallet UTxOs). Off-chain builders now bundle the new blueprint
(`off-chain/src/blueprint.generated.ts` rebundled via `npm test` pretest)
and `expireUnfunded` returns collateral to the originator. Validators
remain **unaudited** beyond the audit fix list in `AUDIT-FIXES-BACKEND.md`.

## Update 2026-12-11 (seventh) — security-review-fixed commitment validator redeployed (CURRENT)

The residual-risk security review (`SECURITY-REVIEW.md`, internal review —
not an audit) fixed five further demonstrated defects in
`commitment.ak`: distinct-token collateral not preserved in continuing
UTxOs, publish not verifying collateral is actually locked, dispute bond
unaccounted on the settle path, smuggled `bond_paid`/`penalty_bps`, and
smuggled `collateral_released` (each pinned by an Aiken fail-test that
failed pre-fix; `aiken check` 51 checks, 0 errors, no code changes during
this deploy). The fixed validator was redeployed to preprod from the
canonical blueprint (sha256
`5321badaf55e97f01a952b23d6cb2fe2553b917d58686f188e55ab8603bc8c72` at
`blueprint/plutus.json`; unparameterised code hash `694efdf8…`). Deploy
was scoped to the commitment validator only via the new
`RHESTRA_DEPLOY_ONLY=commitment.commitment.spend` filter in
`off-chain/scripts/deploy-preprod.mjs` (one tx; giftcard purposes not
redeployed this run — see below).

**CURRENT `commitment.commitment.spend`** (parameterised
`system_start_ms=1655683200000`, `slot_length_ms=1000`):

- script hash: `1c7667372a27c2ccf0b12e7a5811ecffb6a929f06c061c39364a8ff3`
- script address: `addr_test1wqw8veeh9gnu9n8skyh85kq3anlmd2ff7pkqv8pexe9glucyjzava`
- reference-script tx:
  `9d6102ef9e934c0ecd3c954d11e48a5ede3d472e3aef0f4c2f758d5555d885c3`,
  block 5517117, epoch 330 (ref UTxO `9d6102ef…85c3#0`, 47,129,850
  lovelace, at the deployer wallet; verified via Koios `tx_info` +
  `utxo_info` and the Demeter/Mesh provider view — on-chain
  `scriptHash` on the ref UTxO equals the dry-run manifest hash above)
- fee 639,557 lovelace

**SUPERSEDED-PRE-SECURITY-FIXES:** script hash
`96572ca5e0b8b6f059e0ac6e77d7f04acaa0de10e08ff027766fb55d`
(`addr_test1wzt9wt99uzutduzeuzkxua7h7p9v4gx7zrsglup8wehm2hgx2l2st`, ref tx
`50688177…6703`, block 5517010) — the sixth-update deployment. It fixes
ExpireUnfunded but lacks the five security-review fixes above. Do not
deploy new commitments against it. Its reference-script UTxO remains at
the deployer wallet.

**SUPERSEDED-VULNERABLE:** script hash
`eb354e6cc96155daea47e5c8ccb5d25403db638726c976fee57bb3c3`
(`addr_test1wr4n2nnve9s4tkh2glju3n946f2q8kmrsunvjah7u4am8scv5qd6d`, tx
`9ad58e48…3714`, block 5516429) — unchanged from the sixth update. The
two locked run-1/run-2 Settling UTxOs (30 ADA total) remain at that
address and are unaffected by this redeploy (only `eb354e6c…` bytes can
spend them; see fifth update). Its reference-script UTxO also remains at
the deployer wallet.

Giftcard purposes were **not** redeployed in this run (commitment-only
scope, above). Their code and hashes are unchanged, and the existing
reference UTxOs remain valid:
`giftcard.gift_card.mint` `a8df9ca1…4d85b` (duplicate ref tx
`5f0b55b4…ed09a`, block 5517017, still at the deployer wallet) and
`giftcard.redeem.spend` `384477cc…00bad793` (original ref tx
`a9b155b5…`, block 5516434, still valid). No duplicate giftcard
reference UTxOs were created this run.

Deployer balance: 9,915,104,867 → **9,914,465,310 lovelace**
(Δ −639,557 = the single commitment deploy fee; the 47,129,850-lovelace
reference-script deposit remains in a wallet UTxO). Validators remain
**unaudited** beyond the fix lists in `AUDIT-FIXES-BACKEND.md` and
`SECURITY-REVIEW.md`.
