# RHESTRA — Preprod Deployment Manifest

Status: **BLOCKED — not deployed** (2026-12-10). No transaction was submitted.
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
