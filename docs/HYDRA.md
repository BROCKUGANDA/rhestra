# Hydra Head integration (Rhestra)

Layer-2 state channel for commitment-script UTxOs: deposit a script
UTxO into a Head **preserving script address + datum**, spend it on L2
under the *same* validator (isomorphic execution), settle back to L1
on close/fanout. L1 publish/fund/settle remains the default path;
Hydra is opt-in per deployment.

## Topology

Delegated single-operator head (per Cardano scalability guidance):
this server operates one `hydra-node`; counterparties join as Head
parties when one opens. All parties must run identical
contestation/deposit periods + ledger protocol parameters or the head
won't form. Production: `--contestation-period >= 43200s` (12h+);
short periods are smoke-test only.

## Runtime (proven 2026-12-12, offline mode)

Single-party offline head smoke-tested end-to-end (init state →
initial UTxO → signed L2 payment → `SnapshotConfirmed`):

```bash
docker pull ghcr.io/cardano-scaling/hydra-node:latest
docker run --rm -v $PWD/creds:/data ghcr.io/cardano-scaling/hydra-node \
  gen-hydra-key --output-file /data/hydra
# fuel wallet: cardano-cli address key-gen -> cardano.sk/cardano.vk;
# fund its address (preprod) for L1 protocol fees.
docker run -d --name hydra-rhestra \
  -v $PWD/creds:/creds -v $PWD/persist:/persist \
  -v $PWD/protocol-parameters.json:/run/secrets/protocol-parameters.json:ro \
  -p 4001:4001 ghcr.io/cardano-scaling/hydra-node \
  --offline-head-seed 0001 --initial-utxo /creds/initial-utxo.json \
  --hydra-signing-key /creds/hydra.sk --hydra-verification-key /creds/hydra.vk \
  --persistence-dir /persist --api-host 0.0.0.0 --api-port 4001 \
  --ledger-protocol-parameters /run/secrets/protocol-parameters.json
curl localhost:4001/snapshot/utxo   # initial UTxO set
```

`protocol-parameters.json` = upstream `hydra-cluster/config` file
(zero fees, `maxTxSize` 10250 fanout-safe cap, L1 `utxoCostPerByte`).

## Production chain backend (pick one)

1. **Own cardano-node (direct socket)** — bootstrap preprod/mainnet
   node (Mithril snapshot), run:
   `--testnet-magic 1 --node-socket node.socket --network preprod`
   plus cardano signing/verifying keys (fuel wallet).
   ⚠️ Attempted 2026-12-12 on this workstation: latest preprod
   snapshot is **20.51 GiB**; three download attempts died on
   connection resets / WSL service hangs under parallel-transfer
   load (max ~6.5G unpacked). Abandoned as too large for this link —
   do this on the VPS (or a host with unmetered bandwidth), where
   Mithril restore completes in <20 min per upstream docs.
2. **Blockfrost backend** — `--blockfrost <file>` with a *real*
   Blockfrost project ID. ⚠️ Demeter keys do **not** work here: the
   backend derives the network environment from the Blockfrost
   project-ID format (`Unknown environment` otherwise). Do not
   specify `--testnet-magic`/`--mainnet` in this mode. This is the
   recommended production path until the VPS node exists.

Set `HYDRA_API_URL=http://<host>:4001` on the app service only when
the node is reachable from it (private network/VPS; the API has no
auth by default — never expose it publicly).

## App surface

- `GET /api/chain/hydra` — `{configured, reachable, utxoCount,
  snapshotNumber, signatures}` (no secrets).
- `POST /api/chain/hydra` (member+, rate-limited):
  `{action:"init"|"close"|"fanout"}` posts the lifecycle command;
  `{action:"deposit", utxo:{...}}` drafts a plain-UTxO deposit at the
  node, partial-signs with the operator wallet, submits to L1.
  Spendable on L2 only after `CommitFinalized`.
- Script-UTxO deposits that must stay script-controlled on L2 use a
  **blueprint** (node evaluates/balances; explicit outputs define L2
  ownership) — see Hydra docs "commit script UTxO"; app-side blueprint
  construction is a follow-up, plain deposits + L2 submission are live.

## Known limits

- Deposit maturation default ≈ 1h (activation + snapshot + settlement);
  `--deposit-activation`/`--deposit-period` are consensus-agreed
  params — all parties must match.
- Close → contestation window → fanout: funds are not L1-final until
  fanout completes. Never treat L2 state as L1 settlement.
- One Head per operator deployment today; sharding = more heads.
