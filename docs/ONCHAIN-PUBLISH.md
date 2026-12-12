# On-chain publish (preprod) — operator setup

`POST /api/chain/publish` lets an authenticated operator publish an
engine **Draft** commitment onto Cardano **preprod** with one action:
the server builds the `createCommitment` (initial lock) transaction
with MeshJS, signs it with the operator wallet, submits it, and stamps
the real tx hash + block onto the engine commitment
(`onchainTxHash`, plus a `publish` entry in `txs`). The TS engine stays
authoritative for app state — the commitment remains `draft` in-engine
until the normal simulated publish transition runs. Fund/settle
on-chain wiring is follow-up scope (see below).

Current deployed script (`commitment.commitment.spend`, parameterised
`system_start_ms=1655683200000`, `slot_length_ms=1000`):
script hash `1c7667372a27c2ccf0b12e7a5811ecffb6a929f06c061c39364a8ff3`,
address `addr_test1wqw8veeh9gnu9n8skyh85kq3anlmd2ff7pkqv8pexe9glucyjzava`
(DEPLOYMENT.md, seventh update). The app embeds that validator's
compiled code (`rhestra/src/server/chain/commitment-spend-code.ts`,
generated verbatim from `blueprint/plutus.json`); a unit test asserts
the parameterised address/hash so a stale copy fails loudly after any
on-chain rebuild. Regenerate the embedded code after rebuilding the
on-chain component.

## Configuration (all server-side, process env only)

| Variable | Meaning |
|---|---|
| `RHSTRA_OPERATOR_MNEMONIC` (or `RHESTRA_OPERATOR_MNEMONIC`) | Operator wallet mnemonic words. Alternative to the wallet file. |
| `RHESTRA_OPERATOR_WALLET_FILE` (or `RHSTRA_OPERATOR_WALLET_FILE`) | Path to a MeshWallet JSON file `{ "mnemonic": [...] }` (or plain words). |
| `DEMETER_KEY` / `DEMETER_API_KEY` | Demeter preprod Blockfrost key (used as the first host label: `https://<key>.cardano-preprod.blockfrost-m1.dmtr.host/api/v0`). |
| `RHESTRA_DEMETER_KEY_FILE` | Path to a file containing the Demeter key. Default: `/home/vader/rhestra-preprod-wallet/demeter.key`. |
| `KOIOS_PREPROD_KEY` | Fallback provider key when no Demeter key is available (`KoiosProvider("preprod", key)`). |
| `PREPROD_SYSTEM_START_MS` / `PREPROD_SLOT_LENGTH_MS` | Genesis overrides; defaults `1655683200000` / `1000` (verified — see DEPLOYMENT.md for the Byron-start trap). |
| `RHESTRA_WSL_DISTRO` | WSL distro name when the app runs on Windows and resolves a `/home/...` wallet/key path via `\\wsl.localhost\<distro>\...`. Default `Ubuntu`. |

Behaviour when unconfigured: with no operator wallet env/file the
endpoint answers **404** (feature disabled, same shape as the
demo-session gate) and constructs no provider or wallet. Provider auth
failure answers **503**. Submission timeout/uncertainty answers
**502 `submit_uncertain`** — the UI then shows reconcile guidance and
never auto-resubmits.

## Security notes (read before enabling anywhere)

- **The operator wallet is a hot wallet.** It holds the mnemonic in
  server process memory and signs autonomously. That is acceptable for
  **preprod testnet only**. For mainnet, publishing authority must move
  to a multisig / hardware-backed arrangement — do not reuse this
  service with a funded mainnet mnemonic in env.
- Wallet and key files must live **outside the repo** (e.g.
  `/home/vader/rhestra-preprod-wallet/`, mode `600`). Never commit
  them, never paste them into logs, tickets, or chat. The server never
  logs or returns mnemonic/key material; errors are sanitised.
- The wallet needs only test ADA: collateral locked per publish plus
  fees (~0.2 ADA). Keep the balance small on principle.
- Party key hashes in the datum default to the operator wallet where
  the engine holds only demo label addresses (see
  `rhestra/src/server/chain/commitment-data.ts`). Real per-actor
  credentials are follow-up scope.
- Preprod only: network id 0 is hard-coded in the wallet/provider
  construction path. There is no mainnet configuration switch.

## Endpoint contract

`POST /api/chain/publish` — auth: session cookie with the `publish`
capability (member/governance, org-scoped like the engine publish
action); rate-limited (10/min/IP). Body: `{ "commitmentId": "CM-XXXXXX" }`
for an existing Draft ADA commitment.

Responses: `200 { txHash, blockHeight, slot, scriptAddress, explorerUrl }`
on success; `404` feature disabled / unknown commitment; `403` role or
org scope; `409` already published on-chain; `422` non-Draft,
non-ADA, or settlement-scale guard; `502` build/sign failure or
`submit_uncertain`; `503` provider authentication/availability.

## Follow-ups (not in this slice)

- On-chain fund / complete-funding / settle wiring through the same
  operator service seams (`buildAndSubmit` in
  `rhestra/src/server/chain/publish.ts` is shaped for extension).
- Per-actor wallet credentials replacing the operator-pkh party
  fallback in datum mapping.
- Mainnet multisig/hardware operator arrangement (see security notes).
- Post-submit reconciliation job: poll `onchainTxHash` outcomes that
  ended `submit_uncertain` instead of relying on manual explorer checks.
