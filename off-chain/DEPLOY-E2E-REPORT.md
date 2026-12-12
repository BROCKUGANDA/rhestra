# RHESTRA — Preprod Deploy + E2E Report (credentials hunt, 2026-12-11)

Network: Cardano **preprod** testnet only (network id 0, magic 1). No mainnet
activity. Contracts remain **unaudited**.

**Result: NOT DEPLOYED, E2E NOT RUN.** A fresh funded-wallet path was built
(§2), but funding is blocked at the official faucet (§3) and no provider key
exists (§4). No transaction was submitted; nothing below was simulated.

## 1. Credentials hunt (paths + variable NAMES only; no values printed)

Owner claim ("added the koios key and wallet in .env") **not corroborated** —
same result as the two prior inventories. Variable-name inventory:

| Location | Variable names present |
|---|---|
| `C:/RHESTRA/.env` | `DATABASE_URL` (SET) |
| `C:/RHESTRA/off-chain/.env` | does not exist |
| `C:/RHESTRA/off-chain/.env.example` | `DEMETER_API_KEY` (EMPTY), `MNEMONIC` (EMPTY) |
| `C:/RHESTRA/rhestra/.env`, `.env.local` | do not exist |
| `C:/RHESTRA/rhestra/.env.example` | `NODE_ENV`, `NEXT_PUBLIC_SITE_URL`, `SESSION_SECRET`, `PAYSTACK_SECRET_KEY` (EMPTY), `KOIOS_PREPROD_KEY` (EMPTY), `RHESTRA_CHAIN_MODE` (EMPTY), `BF_PREPROD_KEY` (EMPTY), `RHESTRA_CONTACT_EMAIL` |
| `C:/Users/HP/.env` | `SEMGREP_TOKEN`, `CONTEXT7_API_KEY`, `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`, `WORKOS_CLAIM_TOKEN`, `EXA_API_KEY` (none Cardano) |
| `C:/Users/HP/.env.example` | `BIDPROOF_*` names only (none Cardano) |
| `C:/Users/HP/.env.opencode` | `SUPERMEMORY_API_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `GITLAB_TOKEN`, `EXA_API_KEY`, `E2B_API_KEY` (none Cardano) |
| `C:/Users/HP/tmp/.env` | `HR_API_KEY`, `OXLO_API_KEY`, `UPCLOUD_API_TOKEN` (unrelated) |
| `C:/TRACEWARDEN/**/.env*` | only `.env.example` files (`apps/web`, `infrastructure/docker`, `services/api`); names are TraceWarden/Bittensor-service names, no Cardano names |
| WSL Ubuntu user `vader` `~/.env*` | no home-level `.env*` files |
| WSL `~/actions-runner-aurelith/.env` | `LANG` only |
| WSL `~/.hermes/.env`, `.env.example` | agent/tooling names only; no Cardano names |
| WSL `~/aurelith/**/.env.example`, `~/aurelith-deploy/**/.env.example` | Firebase/Solana names (incl. `NEXT_PUBLIC_SOLANA_RPC_URL`); no Cardano names |
| WSL `~/.orzaryn-env.sh` | `PATH`, `SOLANA_PLATFORM_TOOLS_DIR`, `PROGRAM_DIR`, `REPO_PROGRAM` |
| WSL `~/.config` | `GitHub`, `compact`, `configstore`, `cursor`, `fish`, `gcloud`, `ghostty`, `gno`, `ibus`, `kimchi`, `nextjs-nodejs`, `solana`, `ubuntu-insights` — no cardano/koios/demeter dir |
| WSL `~/rhestra*` | no such directory |
| WSL `~/.bittensor/wallets/` | `tracewarden`, `dev-pool` (Bittensor coldkeys/hotkeys — **not Cardano; not used**) |
| Windows process env; WSL `vader` process env | no `KOIOS*`/`DEMETER*`/`BLOCKFROST*`/`MNEMONIC*`/`RHSTRA*`/`RHESTRA*`/`PREPROD*`/`CARDANO*` names |

Wallet-like files (`*koios*`, `*demeter*`, `*blockfrost*`, `*mnemonic*`,
`*wallet*.json`, excl. `node_modules`/`.venv`/`.next`) under `C:/RHESTRA`:
only source files `rhestra/src/server/koios.ts` and
`rhestra/tests/koios-adapter.test.ts` — no wallet/mnemonic file. Under
`C:/TRACEWARDEN`: none. WSL deep search (`*skey`, payment.addr, wallet*):
only Bittensor wallets, Hermes/Midnight skill docs, and an SVG asset.

**Missing (exact names `scripts/deploy-preprod.mjs` expects):**
`RHSTRA_PREPROD_MNEMONIC` or `RHSTRA_PREPROD_WALLET_FILE`, and
`KOIOS_PREPROD_KEY` or `DEMETER_KEY`/`DEMETER_API_KEY`.

## 2. Fresh preprod wallet (generated — no pre-existing Cardano wallet found)

Generated in WSL Ubuntu as user `vader`, outside any repo, using the canonical
off-chain deps (`@meshsdk/core` 2.0.1, `MeshWallet.brew()` → 24-word mnemonic,
`networkId: 0`):

- Dir: `/home/vader/rhestra-preprod-wallet/` (mode 700)
- `/home/vader/rhestra-preprod-wallet/mnemonic.txt` (mode 600) — words never printed
- `/home/vader/rhestra-preprod-wallet/wallet.json` (mode 600) —
  `{"mnemonic":[...]}` form compatible with `RHSTRA_PREPROD_WALLET_FILE`
- **Payment/change address (public):**
  `addr_test1qrcqxvd8enz2pcxuc5xlcc6cce37mt76x98c722y5v9y2976pygl6z8hqhnds700tmp46y3rpmz67qk5d2g54mzexntqmanyy6`
- Balance at generation: **0 ADA** — Koios preprod
  `POST https://preprod.koios.rest/api/v1/address_info` returned `[]`
  (HTTP 200, keyless read) for this address.

Gate re-verified with this file (WSL, `cd /mnt/c/RHESTRA/off-chain`):
`PREPROD_SYSTEM_START_MS=1655683200000 PREPROD_SLOT_LENGTH_MS=1000
RHSTRA_PREPROD_WALLET_FILE=$HOME/rhestra-preprod-wallet/wallet.json
node scripts/deploy-preprod.mjs --submit`
printed the manifest, then refused with only the provider-key complaint:
`Refusing to submit: missing KOIOS_PREPROD_KEY or DEMETER_KEY. Nothing sent.`
(wallet file parses; nothing submitted).

## 3. Faucet outcome — BLOCKED (owner-only step)

Mechanism verified from primary sources (official docs page
`https://docs.cardano.org/cardano-testnets/tools/faucet`, its open-source
component `src/components/Faucet.tsx` in `input-output-hk/cardano-documentation`,
and Mesh `testnet-setup` guide): the faucet is a web form backed by

```
GET https://faucet.preprod.world.dev.cardano.org/send-money?address=<addr>&api_key=<issued-key>&g-recaptcha-response=<token>
```

(preview/vasil siblings follow the same shape). The form requires a completed
**reCAPTCHA v2** and optionally an **issued faucet API key** for additional
allocated funds. Amount without a key is the small default allocation; with a
key it is the key's issued allocation. Either way a human-completed CAPTCHA
token is required — no CAPTCHA bypass was attempted.

Bounded probes of the documented endpoint only (3 total, no retries,
no token guessing):

| Probe | Verbatim response |
|---|---|
| `address=<new wallet>&api_key=&g-recaptcha-response=` | HTTP 200 `{"error":{"tag":"FaucetWebErrorInvalidApiKey"}}` |
| `address=<new wallet>` (api_key omitted) | HTTP 200 `{"error":{"tag":"FaucetWebErrorInvalidApiKey"}}` |
| `address=<new wallet>&g-recaptcha-response=` (api_key omitted) | HTTP 200 `{"error":{"tag":"FaucetWebErrorInvalidApiKey"}}` |

So the preprod faucet currently rejects keyless requests outright
(`FaucetWebErrorInvalidApiKey` before any CAPTCHA check). Funding this wallet
therefore requires **bespoke owner action**: either an issued faucet API key
(+ human CAPTCHA solve on the web form), or a direct test-ADA transfer from
an already-funded preprod wallet. Target on funding: ≥ 25 ADA
(deploy 3 × 2 ADA reference UTxOs + fees, E2E ~10–15 ADA, collateral/headroom).

Exact owner action: open `https://docs.cardano.org/cardano-testnets/tools/faucet`,
select **preprod**, action **receive test ada**, paste
`addr_test1qrcqxvd8enz2pcxuc5xlcc6cce37mt76x98c722y5v9y2976pygl6z8hqhnds700tmp46y3rpmz67qk5d2g54mzexntqmanyy6`,
complete the CAPTCHA, submit (enter issued faucet API key if one was issued).
Unused test ADA is to be returned to the faucet afterwards per docs
(preprod return address on the same page).

Poll-after-funding (for whoever funds it): Koios preprod
`POST https://preprod.koios.rest/api/v1/address_info` with the address above
until `balance` ≥ 25 ADA (25,000,000 lovelace).

## 4. Provider key / submission path

No `KOIOS_PREPROD_KEY` / `DEMETER_KEY` exists anywhere inventoried (§1).
From Mesh's Koios provider docs: `apiKey` is **optional** ("No" under
Required) and `submitTx` is a documented provider operation, so Koios tx
submission does not intrinsically require a key (keyless reads from
`preprod.koios.rest` verified live in §2). Two caveats, both pre-existing:

1. `scripts/deploy-preprod.mjs` hard-gates on a non-empty
   `KOIOS_PREPROD_KEY` or `DEMETER_KEY`/`DEMETER_API_KEY` before submitting —
   stricter than Koios itself. Supplying a real key satisfies it unchanged;
   relaxing the gate to keyless Koios is a director-visible script change,
   not made here (deploy is blocked on funds first anyway).
2. Mesh `KoiosProvider("preprod")` targets `preprod-api.koios.rest`, which
   TCP-times-out from this host (prior verified fact); the alternate host
   `preprod.koios.rest` answers reads. If that route stays dead, use a
   keyed Demeter Blockfrost port (signup: https://console.demeter.run —
   owner-only) or a Koios key obtained at https://koios.rest/Profile.html
   (owner-only).

Keyless-submission probe: **not attempted** — wallet holds 0 ADA (§2), so no
valid tx exists to submit.

## 5. Genesis parameters (unchanged, verified prior session)

`PREPROD_SYSTEM_START_MS=1655683200000`, `PREPROD_SLOT_LENGTH_MS=1000`
(Shelley slot-0 epoch; Koios raw `systemstart=1654041600` is the Byron start
and would shift deadlines by 19 days — see `DEPLOYMENT.md`).

## 6. Deployment transactions

**None.** Validation posture expected once unblocked (dry-run manifest in
`DEPLOYMENT.md`): one reference-script UTxO tx per purpose-bearing validator
(`commitment.commitment.spend` parameterised hash
`eb354e6c…57bb3c3`, `giftcard.gift_card.mint`, `giftcard.redeem.spend`),
2 ADA output each. Balances: deployer pre = post = **0 ADA**.

Precise blocker chain, in order:

1. **Faucet funding (owner-only):** preprod faucet rejects keyless API
   requests (`FaucetWebErrorInvalidApiKey`, §3) and the web form requires a
   human reCAPTCHA v2 solve; no issued faucet API key exists in any
   inventoried location.
2. **Provider key (owner-only):** no `KOIOS_PREPROD_KEY`/`DEMETER_KEY`
   anywhere (§1, §4); the deploy script refuses to submit without one even
   though Koios itself documents the key as optional.
3. Wallet itself is **ready** (§2) — the moment ≥ ~25 test ADA lands on
   `addr_test1qrc…manyy6` and a provider key is exported, the §2 gate command
   plus `--submit` is the deploy.

## 7. E2E lifecycle

**Not run** (depends on §6). Planned step table unchanged from
`E2E-REPORT.md` §4 (fund provider → create → publish → fund → complete →
prepare → execute → verify settled). No step was attempted, built against
live preprod, signed, or submitted. Failing step: step 0 precondition
(deployer funding), per §3/§6.

## 8. What remains owner-only (exact list)

1. Fund `addr_test1qrc…manyy6` with ≥ 25 test ADA via the web faucet
   (human CAPTCHA; issued faucet API key if one exists) **or** transfer from
   a funded preprod wallet. URL: https://docs.cardano.org/cardano-testnets/tools/faucet
2. Provide `KOIOS_PREPROD_KEY` (https://koios.rest/Profile.html) or a Demeter
   preprod Blockfrost port key (https://console.demeter.run) in the run
   environment (never committed).
3. Director decision still open (prior reports): deploy giftcard reference
   scripts raw alongside commitment, or commitment only.
4. Then: re-run the §2 command **with** the provider key to deploy, record
   tx hashes/blocks in `DEPLOYMENT.md`, then run E2E steps 0–7.

No validator logic changed. No builder code changed. No secrets printed or
committed; the new wallet seed exists only in
`/home/vader/rhestra-preprod-wallet/` (mode 600, outside any repo).
Test-ADA spend: 0 (nothing submitted).
