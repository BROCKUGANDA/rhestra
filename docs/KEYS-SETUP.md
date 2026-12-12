# RHESTRA preprod keys & funding — owner setup guide

Date verified: 2026-12-11. Every step below marked **[V]** was verified against a
primary source or by a live probe on that date; **[I]** is inference.

**Plainly stated:** account creation, wallet connection, and the faucet's human
CAPTCHA cannot be done by an agent. The owner must do §1–§3 themselves. Nothing
below requires creating more than one account: **Route A (Koios) alone is
sufficient** for both app reads and deploy submission.

Context already established (re-verified cheaply where noted): the deployer
wallet at WSL `/home/vader/rhestra-preprod-wallet/` (address
`addr_test1qrcqxvd8enz2pcxuc5xlcc6cce37mt76x98c722y5v9y2976pygl6z8hqhnds700tmp46y3rpmz67qk5d2g54mzexntqmanyy6`)
currently returns `[]` from Koios `address_info` **[V, 2026-12-11]** — i.e. the
address has no on-chain history/balance yet. It needs faucet funds first (§3).

---

## 1. Route A — Koios (recommended, covers everything)

Koios signup is **wallet-based, not email-based**: the Profile page says
"Please Connect your Cardano wallet account using Connect Wallet button in
header to get access to profile page" [S3]. The token it issues is a JWT sent
as `Authorization: Bearer <token>` [S4]; this is also exactly the header Mesh's
`KoiosProvider` sends (verified in the installed `@meshsdk/provider` bundle,
`src/koios.ts`: `Authorization: \`Bearer ${args[1]}\``).

### Checklist

- [ ] 1.1 Go to <https://koios.rest/Profile.html?plan=1> (Free tier subscribe
      link from the tiers table [S2]).
- [ ] 1.2 Click **Connect Wallet** in the header and connect any Cardano wallet
      you control (this is the account identity — there is no email/password
      signup) [S3].
- [ ] 1.3 Select the **FREE TIER** plan and subscribe [S3]. Free tier: 50,000
      requests/day, 100 requests/10 s, 30 s query timeout, CORS open [S2].
      That is ample for RHESTRA's tip reads and a one-shot deploy.
- [ ] 1.4 Copy the auth token shown for your profile. Store it only in a
      gitignored env file / shell env (§4). Tokens are "valid across networks"
      with hit-rates counted separately for mainnet vs testnets (preview+preprod
      combined) [S2] — one token works for preprod.
- [ ] 1.5 Test it (§5, Koios curls). Expected: `200` with a JSON tip array.

### Token provenance — proof/register flow (verified 2026-12-12)

The stored `KOIOS_PREPROD_KEY` (in `rhestra/.env.local`, gitignored) is a paid-tier JWT
issued by the wallet-proof flow, not a dashboard API key:

1. `POST /auth/proof` — sign the proof message (reward address + unix
   timestamp) with the stake key; the worker returns a 5-minute proof JWT.
   Helpers: `koios-website-proof.js` / `utxos-to-csl.mjs` from
   `cardano-community/koios-artifacts` (see the Koios auth guide).
2. `POST /auth/register` with `{proofToken, projID, tier, duration, tx}`
   (pure-ADA UTXOs); inspect the built tx, sign with `cardano-cli`, submit
   via Koios `/submit`, then finalize with the txhash after ≥1 confirmation.
   Paid tiers only (Pro/Premium) — the free tier is not issued via this flow;
   use the public keyless API for free-tier reads.

Verified against the stored token's own claims (decoded 2026-12-12, signature
not re-verified): `projID` matches `KOIOS_PROJECT_ID` in `rhestra/.env.local`,
`tier=1`, `exp` 2027-12-05. Renewal = repeat proof + register for the same
`projID` (re-sign the proof inside batch loops; proofs expire in 5 minutes).

`cardano-cli` on this host: **11.7.0.0** (official IntersectMBO win64 bundle at
`%USERPROFILE%\.local\cardano-cli\cardano-cli-win64\`, `cardano-cli` on PATH via
scoop shims). v11 note: keygen is `latest key generate-mnemonic --size 24`
+ `latest key derive-from-mnemonic`, and stake-address build needs the
non-extended verification key (`latest key non-extended-key`) — smoke-tested
end-to-end 2026-12-12. Demeter runs side by side with its own mechanism
unchanged (§2): per-network port key in root `.env` as `DEMETER_KEY`.

### Does Koios require a key for preprod tx submission?

**No — not as a gate.** **[V]** Three independent evidences:

1. The OpenAPI spec's global security is `security: [- {}, - bearerAuth: []]`
   (auth optional), and the `POST /submittx` operation carries no per-operation
   security requirement [S4].
2. Live probe 2026-12-11: `POST https://preprod.koios.rest/api/v1/submittx`
   with empty CBOR and **no key** returned HTTP **400**
   `TxSubmitFail / DecoderErrorDeserialiseFailure` — the request reached the
   transaction decoder, i.e. submission is not auth-gated; only the payload was
   rejected [S4, live probe].
3. The Cardano Developer Portal likewise states Koios' public tier "needs no
   key" and a token only raises limits [S5].

Caveat **[I]**: public-tier submissions still share the 5,000 req/day public
budget [S2]; a free key removes that risk for deploy day. Also note the correct
endpoint path is `/api/v1/submittx` (Mesh uses it); `/api/v1/submit/submit_tx`
returns Koios' `Query not Found!` 404 **[V, live probe]**.

### Header-name contradiction (unavoidable, read this)

- Koios spec + Mesh deploy path: **`Authorization: Bearer <token>`** [S4] **[V]**.
- `rhestra/.env.example:20` comments "sent as x-api-key when set", and
  `rhestra/src/server/koios.ts:99` indeed sets `headers["x-api-key"]`.
  **[V, repo]** Live probe: a bogus `x-api-key` on `/tip` returned 200 (ignored
  or accepted) while a bogus `Authorization: Bearer` returned **403** — so
  Koios treats Bearer as the credential and appears to ignore `x-api-key`
  **[V, live probe 2026-12-11]**.
- Practical effect: the *app's* reads work either way (public tier answers
  keyless **[V, live]**; worst case the app runs on public limits). The
  *deploy script* uses Mesh/Bearer, which matches the spec. For your own curl
  tests use **Bearer**. No code change is proposed by this guide.

---

## 2. Route B — Demeter (alternative only; skip if Route A works)

Current Demeter docs [S6]: sign in at `https://console.demeter.run`, create a
**Blockfrost port**, and — critical — **select the network (Preprod) at port
creation time**, because "Each port serves one network, chosen when you create
it, and its key belongs to that network" [S6]. The Developer Portal says the
same: "create a Blockfrost port, selecting the network. Each port serves one
network" [S5]. Demeter free tier: 5 req/s, ~430k req/day [S6].

### Checklist

- [ ] 2.1 Sign up / sign in at <https://console.demeter.run> (owner step).
- [ ] 2.2 Create a project → **Blockfrost port** → network = **Preprod**
      (not Mainnet). **[V]** from [S5][S6].
- [ ] 2.3 Open the port's page and copy its API key (`dmtr_…`). Treat the whole
      key-in-host URL as a secret [S5].
- [ ] 2.4 Test (§5, Demeter curls) against the current host
      `cardano-preprod.blockfrost-m1.dmtr.host` with the `project_id` header
      [S6]. Expected: `200` with latest-block JSON.
- [ ] 2.5 Put the key in env as `DEMETER_KEY` or `DEMETER_API_KEY` (§4).

### Why the previously supplied `dmtr_…` token fails — and a host mismatch in this repo

- **[V]** Demeter docs: "The key decides which network answers, so a preprod
  key sent to the mainnet host returns preprod data" and conversely a
  mainnet-scoped key will not serve preprod [S6]. A token authenticating to
  neither Koios preprod (403) nor Demeter preprod (401) is therefore most
  consistent with a **mainnet port** (or an expired/revoked key) **[I]**.
  Decisive owner test: call the *mainnet* host with that token (§5) — a 200
  there proves it is a mainnet port.
- **[V, contradiction]** `off-chain/scripts/deploy-preprod.mjs:136` builds the
  old host `https://${key}.cardano-preprod.blockfrost-m1.demeter.run/api/v0`,
  while current Demeter docs give `…blockfrost-m1.dmtr.host` [S6]. Live probe:
  both hosts answer HTTP 401 unauthenticated, so the old host is still alive
  **[V, 2026-12-11]** — but for any *new* port use the `dmtr.host` curl in §5 to
  verify the key, and expect the deploy script's host to be updated separately
  if Demeter retires `demeter.run`. Route A avoids this entirely.

---

## 3. Faucet — fund the deployer wallet (human-only, ~2 minutes)

### Checklist

- [ ] 3.1 Open the official faucet page linked from the Cardano docs
      (<https://docs.cardano.org/cardano-testnets/tools/faucet>) [S7], or the
      preprod faucet directly: <https://faucet.preprod.world.dev.cardano.org/basic-faucet>.
      **[V]** The basic form asks for `address (required)` and an optional
      `api key` [S8 form fields; live page title/fields, 2026-12-11].
- [ ] 3.2 Select the environment **preprod** and action **receive test ada**;
      enter the deployer address exactly:
      `addr_test1qrcqxvd8enz2pcxuc5xlcc6cce37mt76x98c722y5v9y2976pygl6z8hqhnds700tmp46y3rpmz67qk5d2g54mzexntqmanyy6`
      (must be a bech32 testnet address — `addr_test1…`; mainnet `addr1…`
      addresses are rejected) [S7].
- [ ] 3.3 Leave **api key blank**, solve the **reCAPTCHA v2** ("I am not a
      robot") challenge **[V, owner step — agents cannot do this]**, click
      **Receive test ada** [S7].
- [ ] 3.4 Wait: docs promise "Funds will be in the testnet account you specified
      within a few minutes" [S7]. Verify via §5 address curl (expect a
      non-empty `address_info` / UTxO balance > 0).

### Amount and cooldown

- **Amount: 10,000.2 ADA per request** (10000200000 lovelace) **[V in the
  operator-published preprod/preview faucet config example** — IOHK's
  cardano-playground faucet-setup guide lists this lovelace value as the
  standard Preview/Preprod faucet UTxO size [S9]; the faucet software pays
  exactly the per-key `lovelace` from its config [S8]]. The live instance's
  config is operator-held (sops-encrypted secrets [S9]), so treat 10,000 ADA as
  the documented operating value, not a protocol guarantee **[I for the live
  instance]**.
- **Cooldown: one request per address per 24 hours** on the reCAPTCHA path
  **[V in operator-published config**: `recaptcha_limits.default` shows
  `per_address: 86400` s [S9]; the faucet code enforces per-address windows
  from config and returns `FaucetWebErrorRateLimitExeeeded` with the wait time
  when exceeded [S8]]. A global per-key cap also exists in config [S8].
- Repeat requests inside the window fail by design — that is the cooldown, not
  a broken faucet. Return spent test ADA to the faucet when done, per docs
  guidance [S7].

### Is the faucet `api_key` obtainable programmatically? — Definitively no (publicly)

**[V]** From the faucet source (`Web/Auth.hs`, `decideBetweenKeyAndCaptcha`):
an `api_key` is looked up in the operator's server-side config map
(`fcfApiKeys`); if absent/invalid the request falls back to Google reCAPTCHA
siteverify; if neither passes it is rejected (`FaucetWebErrorInvalidApiKey`)
[S8]. Keys are generated by faucet operators, stored in sops-encrypted secret
files, and issued at their discretion (e.g. allocated SPO/delegation amounts)
[S9]. There is no signup, endpoint, or issuance flow for them in the docs or
source [S7][S8][S9]. The earlier probe result
`FaucetWebErrorInvalidApiKey` for a keyless API call is exactly this gate
working as designed. **The human reCAPTCHA web form in §3.1–3.3 is the only
public path.** The GET shape
`…/send-money?address=…&api_key=…&g-recaptcha-response=…` matches the source's
`SendMoneyQuery`/`ApiKeyProtected` types [S8], but the `g-recaptcha-response`
token can only be minted by a human completing the challenge in a browser.

---

## 4. Where each value goes in this repo (no real values here, ever)

Cross-checked 2026-12-11 against `rhestra/.env.example`,
`off-chain/.env.example`, and `off-chain/scripts/deploy-preprod.mjs`. **[V]**

### 4.1 App reads — `C:/RHESTRA/rhestra/.env.local` (gitignored: `rhestra/.gitignore:7-9`) **[V]**

```dotenv
KOIOS_PREPROD_KEY=<your Koios free-tier token from §1.4>
RHESTRA_CHAIN_MODE=preprod
```

Semantics **[V, rhestra/.env.example:19-30]**: `RHESTRA_CHAIN_MODE=preprod`
attempts Koios reads even keyless (rate-limited); an explicit `simulated`
always wins; a failed Koios read falls back to simulated and reports
`mode:"simulated"` — never faked as preprod. The preprod base URL defaults to
`https://preprod.koios.rest/api/v1` (override: `KOIOS_PREPROD_URL`).
`BF_PREPROD_KEY` is superseded — hosted Blockfrost preprod shuts down
2026-12-30; the app ignores it [rhestra/.env.example:35-38] **[V]**.

### 4.2 Deploy — shell environment, NOT a file (important correction)

`deploy-preprod.mjs` reads **only `process.env`** — it imports no dotenv
loader **[V, deploy-preprod.mjs:1-26,104-128]**. Consequences:

- `off-chain/.env.local` would be **ignored** by this script. (It is also
  **not gitignored**: root `.gitignore:9` covers `.env` only, and
  `git check-ignore` confirms `off-chain/.env.local` is unignored **[V]** —
  do not put secrets there.)
- Export the variables in the shell that runs the deploy (WSL bash for the
  wallet path below). Gate logic **[V, deploy-preprod.mjs:104-194]**: refuses
  to submit (exit 2, nothing sent) unless `--submit` **and** a wallet
  (mnemonic env *or* wallet file) **and** a provider key are all present.

```bash
# Run inside WSL (the wallet lives there) from C:\RHESTRA\off-chain (mapped path)
export KOIOS_PREPROD_KEY='<token from §1.4>'        # Route A; OR:
# export DEMETER_API_KEY='<dmtr_ key from §2.3>'     # Route B (DEMETER_KEY also accepted)
export RHSTRA_PREPROD_WALLET_FILE='/home/vader/rhestra-preprod-wallet/wallet.json'
export PREPROD_SYSTEM_START_MS=1655683200000        # already solved; do not "fix" — see DEPLOY-E2E-REPORT.md
export PREPROD_SLOT_LENGTH_MS=1000
node scripts/deploy-preprod.mjs --submit
```

- Provider precedence **[V, deploy-preprod.mjs:121-137]**: `KOIOS_PREPROD_KEY`
  wins → `KoiosProvider("preprod", key)`; otherwise `DEMETER_KEY` /
  `DEMETER_API_KEY` → Blockfrost provider (old `demeter.run` host, §2 caveat).
- `RHSTRA_PREPROD_WALLET_FILE` accepts JSON `{"mnemonic":[…]}` or plain
  space-separated words **[V, deploy-preprod.mjs:104-119]** — matching the
  generated WSL wallet after §3 funds it. The mnemonic env alternative is
  `RHSTRA_PREPROD_MNEMONIC` (prefer the file; never paste words into chat/logs).
- `off-chain/.env.example` (`DEMETER_API_KEY`, `MNEMONIC`, `INDEXER_URL`) is
  for the *other* off-chain scripts' shared-`.env` convention
  **[V, off-chain/.env.example:1-21]** — `deploy-preprod.mjs` does not read it.
- Dry-run first (no keys/network/writes) **[V, deploy-preprod.mjs:173-185]**:
  `node scripts/deploy-preprod.mjs` prints the manifest and the gate message.

---

## 5. Verification curls (placeholders only — run after §1/§2/§3)

```bash
# Koios key test — expect HTTP 200 + tip JSON (hash/epoch_no/abs_slot/block_no) [S4][S5]
curl -s -H "Authorization: Bearer $KOIOS_PREPROD_KEY" \
  https://preprod.koios.rest/api/v1/tip

# Koios funds check — expect [] before funding, a balance object after §3 [V]
curl -s -X POST -H 'Content-Type: application/json' \
  -d '{"_addresses":["addr_test1qrcqxvd8enz2pcxuc5xlcc6cce37mt76x98c722y5v9y2976pygl6z8hqhnds700tmp46y3rpmz67qk5d2g54mzexntqmanyy6"]}' \
  https://preprod.koios.rest/api/v1/address_info

# Demeter preprod port test — expect HTTP 200 + latest-block JSON [S6]
curl -s -H "project_id: $DEMETER_API_KEY" \
  https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0/blocks/latest

# Wrong-network confirmation test for the old dmtr_ token — 200 here = it is a MAINNET port [S6]
curl -s -H "project_id: $DMTR_OLD_TOKEN" \
  https://cardano-mainnet.blockfrost-m1.dmtr.host/api/v0/blocks/latest
```

Expected-status summary: Koios valid key → `200`; Koios **bogus Bearer →
403** **[V, live probe]**; Demeter missing/unknown key → **401 with empty
body** [S6]; Demeter over limit → **429 empty body** [S6]; Koios public/no key
on `/tip` and empty-CBOR `/submittx` reaches the handler → `200` / `400`
respectively **[V, live probes §1]**.

---

## 6. Troubleshooting

| Symptom | Meaning | Action |
|---|---|---|
| Koios `403` with `Authorization: Bearer …` | **[V]** Token presented but rejected (bogus/expired/not a Koios token — e.g. a `dmtr_…` Demeter key sent to Koios). Koios spec: bearerAuth is a JWT from the Profile page [S4]. | Re-copy token from Profile (§1.4); confirm no quoting/whitespace. |
| Koios `200` keyless on `/tip`; `400 TxSubmitFail` on empty `/submittx` | **[V]** Normal public tier — auth optional [S4]. | No action; add free key only to raise limits [S2]. |
| Koios `Query not Found!` 404 | **[V]** Wrong path (e.g. `/submit/submit_tx`). Correct: `/api/v1/submittx` [S4]. | Fix path. |
| Demeter `401`, empty body | **[V]** Missing or unknown key [S6]. | Check `project_id` header value; use the key from the port page (§2.3). |
| Demeter `429`, empty body | **[V]** Over per-minute/daily limit (free: 5 req/s, ~430k/day) [S6]. | Wait/back off; per-minute window clears <1 min [S6]. |
| Token works on mainnet host, fails preprod host | **[V]** mechanism [S6] / **[I]** diagnosis: port was created as **Mainnet** — key scope decides network [S6]. | Create a new port with network = Preprod (§2.2). This matches the old token's behaviour. |
| Deploy prints `Refusing to submit: missing …` exit 2 | **[V]** Gate in `deploy-preprod.mjs:187-193`: wallet and/or provider key not in the *shell* env. | §4.2 exports; remember `.env.local` is not read by this script **[V]**. |
| Deploy skips `commitment.spend` | **[V]** `PREPROD_SYSTEM_START_MS`/`PREPROD_SLOT_LENGTH_MS` unset (`deploy-preprod.mjs:155-160`). | Export both (§4.2); values already solved. |
| Faucet: `FaucetWebErrorInvalidApiKey` | **[V]** No valid operator api_key **and** no valid reCAPTCHA response — expected for raw API calls [S8]. | Use the web form + CAPTCHA (§3). There is no public key issuance [S8][S9]. |
| Faucet: rate-limit error / no funds on repeat | **[V]** Per-address 24 h window (`86400` s in operator config [S9]; code returns wait time [S8]). | Wait 24 h; one address = one payout/day. |
| Faucet: `FaucetWebErrorUtxoNotFound` / nothing after minutes | **[I]** Faucet wallet momentarily out of the standard UTxO size, or slow propagation. | Wait/retry next window; verify address is `addr_test1…` preprod. |
| Wallet `address_info` returns `[]` | **[V]** Address never funded/seen on preprod yet (observed 2026-12-11). | Complete §3, then re-check (§5). |
| `preprod-api.koios.rest` unreachable from this host | Prior verified finding; canonical host `preprod.koios.rest` answers **[V, live]**. | Use `https://preprod.koios.rest/api/v1` everywhere (§4, §5). |

---

## Sources (all accessed 2026-12-11)

- [S1] Koios introduction / network URLs — <https://koios.rest/guide/introduction.html>
- [S2] Koios tiers & pricing — <https://koios.rest/tiers.html>
- [S3] Koios Profile (wallet connect; Free subscribe at `?plan=1`) — <https://koios.rest/Profile.html>
- [S4] Koios OpenAPI spec (bearerAuth JWT; optional global security; `POST /submittx`) — <https://preprod.koios.rest/koiosapi.yaml>; live probes 2026-12-11 (`/tip` 200 keyless & bogus-x-api-key, 403 bogus Bearer; empty-CBOR `/submittx` 400 without key).
- [S5] Cardano Developer Portal, "Use a Provider" (Demeter port-per-network; Koios public tier; `dmtr.host` endpoints; key-in-host caution) — <https://developers.cardano.org/docs/developers/curriculum/production/use-a-provider/>
- [S6] Demeter Blockfrost docs (port per network; `project_id` header; `dmtr.host`; 401/429 empty-body semantics; free-tier limits; key decides network) — <https://demeter.run/docs/blockfrost>
- [S7] Cardano docs, Testnets faucet (UI steps; "within a few minutes") — <https://docs.cardano.org/cardano-testnets/tools/faucet>
- [S8] cardano-faucet source (README endpoints; `Web/Auth.hs` api_key-vs-reCAPTCHA decision; `Web.hs` send-money shapes; config-driven lovelace/limits) — <https://github.com/input-output-hk/cardano-faucet>
- [S9] cardano-playground faucet-setup (operator config: 10000200000 lovelace; recaptcha `per_address: 86400`; api_keys generated/stored by operators in sops secrets) — <https://github.com/input-output-hk/cardano-playground/blob/main/docs/explain/faucet-setup.md>
- Repo (read 2026-12-11): `rhestra/.env.example`, `rhestra/src/server/koios.ts`, `off-chain/.env.example`, `off-chain/scripts/deploy-preprod.mjs`, root + `rhestra/` `.gitignore`, installed `@meshsdk/provider` KoiosProvider source.
