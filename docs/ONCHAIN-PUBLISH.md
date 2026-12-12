# On-chain publish (preprod) — operator setup

`POST /api/chain/publish` lets an authenticated operator publish an
engine **Draft** commitment onto Cardano **preprod** with one action:
the server builds the `createCommitment` (initial lock) transaction
with MeshJS, signs it with the operator wallet, submits it, and stamps
the real tx hash + block onto the engine commitment
(`onchainTxHash`, plus a `publish` entry in `txs`). The TS engine stays
authoritative for app state — the commitment remains `draft` in-engine
until the normal simulated publish transition runs. Fund/settle
on-chain wiring is implemented below (`/api/chain/fund`,
`/api/chain/settle`); expiry/dispute wiring is follow-up scope.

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

## On-chain fund + settle (lifecycle slice)

`POST /api/chain/fund` and `POST /api/chain/settle` extend the same
operator service to the rest of the commitment lifecycle on preprod.
Both share the publish endpoint's guards: 404 when the operator wallet
is unconfigured (checked before any provider construction), 403
capability/org scope, 409 when the action is already recorded
on-chain, 422 for invalid state/amounts, 503 provider auth, and staged
build/sign failures vs `502 submit_uncertain` (never auto-resubmit;
reconcile by tx hash). Engine transitions are unchanged — records are
additive (`onchainFundTxHash`, `onchainPrepareTxHash`,
`onchainSettleTxHash`, `onchainWaterfallSummary`, plus `txs` entries).
Note the publish endpoint only creates the initial Draft lock
(`createCommitment`); the validator `PublishCommitment` spend happens
as the first step of the fund call (recorded as an `onchain_publish`
tx). Likewise settle runs `PrepareSettle` (locked nonce) and then
`ExecuteSettle` in one request.

```
engine (app state, authoritative)        on-chain (preprod script UTxO)
draft  ──POST /api/chain/publish──────►  Draft lock (collateral)
draft  ──POST /api/chain/fund─────────►  Published → Funded/PartiallyFunded
draft  ──POST /api/chain/settle───────►  Settling → Settled (waterfall paid)
       (engine status unchanged by      (operator wallet signs every
        on-chain calls; simulated        spend; provider/oracle pkhs in
        engine actions still work)       the datum are the operator's)
```

Honest boundary: the TS engine remains the app-state authority until
an indexer reconciliation job lands — on-chain records are additive
evidence on the engine commitment, not a state-machine sync. There is
no automatic polling of `submit_uncertain` outcomes or script-address
UTxOs yet.

### `POST /api/chain/fund`

Auth: session cookie with the `fund` capability (member, org-scoped);
rate-limited (10/min/IP). Body:
`{ "commitmentId": "CM-XXXXXX", "reservationId"?, "amountLovelace"?,
"yieldBps"?, "poolId"? }`. Funding terms resolve in order: the named
active engine reservation; else the sole active reservation; else the
operator as sole provider for the remaining on-chain target
(`targetAmount − fundedAmount` in the live datum) at the commitment's
`providerYieldBps`. Partial funding uses `FundCommitment`; reaching
the target exactly uses `CompleteFunding`. Requires a prior on-chain
publish record (422 `not_published_onchain` otherwise; 409
`already_funded_onchain` on repeat).

Responses: `200 { txHash, blockHeight, slot, scriptAddress,
activateTxHash, completing, amountLovelace, steps[] , explorerUrl }`;
`404` disabled/unknown; `403` role/org; `409` already funded;
`422` asset/state/amount guards; `502` build/sign or
`submit_uncertain`; `503` provider.

Validity windows mirror the off-chain builders: the activate spend is
valid only **before** the datum `opensSlot`, funding only **from**
`opensSlot`. The fund service therefore straddles the window in one
request: it activates first, then (bounded) waits for `opensSlot`
before building the funding spend. If the window already opened
before activation, it fails fast with 422 `funding_window_missed`
(the Draft lock can no longer be activated — create a new commitment
with a future window); if the window opens beyond the wait bound it
answers 422 `funding_window_not_open` and funding can be retried once
the window is open (activation already landed).

### `POST /api/chain/settle`

Auth: session cookie with the `settle_execute` capability (settlement
oracle; cross-org like the engine settle actions — no org scope);
rate-limited (10/min/IP). Body:
`{ "commitmentId": "CM-XXXXXX", "repaymentLovelace"? }`. When
`repaymentLovelace` is supplied it must be a positive integer and must
not be below the required minimum — principal + provider yield from
the engine reservations when present, re-derived from the on-chain
datum reservations by the service. The validator requires the
ExecuteSettle repayment input to **equal** full repayment exactly, so
above-maximum values are also rejected (422); omit the field to have
the server derive it. The recorded `waterfall` summary (fee / penalty
 / principal / yield / residual / collateral, lovelace) uses the same
deterministic math as the TS engine waterfall
(`rhestra/src/server/waterfall.ts` ↔ the app-side mirror in
`server/chain/commitment-data.ts`, parity-tested).

Responses: `200 { txHash (execute), prepareTxHash, repaymentLovelace,
waterfall, steps[], explorerUrl }`; `404` disabled/unknown; `403`
role; `409` already settled; `422` not published/not funded on-chain
or repayment bounds; `502` build/sign or `submit_uncertain`;
`503` provider.

Builders used (app-side mirrors of `off-chain/src/commitment.ts`):
`publishCommitment` (activate), `fundCommitment` / `completeFunding`,
`prepareSettle`, `executeSettle` — see
`rhestra/src/server/chain/lifecycle.ts`. Complete-funding as a
standalone endpoint, expiry, dispute/recovery/refund on-chain wiring
and the reconciliation job remain follow-ups.
