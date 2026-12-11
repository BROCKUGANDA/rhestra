# RHESTRA — Cardano commitment protocol

**One-screen summary.** Rhestra is a Cardano protocol for *commitments*:
multi-provider, collateralised obligations that move through a ten-state
lifecycle (publish → fund → prepare → waterfall-settle, with
expire/dispute/recovery/refund branches) and settle through a
deterministic, per-asset-conserving settlement waterfall. The repo contains
three wired-together layers: **Aiken validators** (`on-chain/`, Plutus v3),
**MeshJS transaction builders** (`off-chain/`) driven by a CIP-57 blueprint
(`blueprint/plutus.json`), and a **Next.js app** (`rhestra/`) whose TypeScript
protocol engine is the off-chain projection of the same lifecycle. A Yaci
DevKit devnet (`devnet/`) runs the generated end-to-end smoke test locally.

> **Status, stated plainly:** the validators and builders are **unaudited**
> (no audit is claimed, for Rhestra or for any library contract it may
> compose). **No validator has been deployed to preprod** — see
> [DEPLOYMENT.md](DEPLOYMENT.md) for the exact blockers and required owner
> inputs. Until deployment, the app labels its chain honestly: it runs in
> `simulated` mode unless a Koios preprod key / `RHESTRA_CHAIN_MODE=preprod`
> selects the live-read adapter, and a failed live read is never presented
> as live data. There is **no public demo URL**; run it locally (below).

## Architecture

```mermaid
flowchart TB
    subgraph OC["off-chain/ — MeshJS builders (TypeScript)"]
        CB["commitment.ts builders<br/>publish · fund · settle · dispute …"]
        BP[("blueprint/plutus.json<br/>CIP-57, 6 validators")]
        CB --> BP
    end
    subgraph ON["on-chain/ — Aiken (Plutus v3)"]
        VAL["commitment spend validator<br/>10-state lifecycle + waterfall"]
        GC["giftcard sample validator<br/>(scaffold example, retained)"]
    end
    BP -.->|"compiled scripts"| VAL
    subgraph APP["rhestra/ — Next.js app"]
        UI["Console UI (19 routes)"]
        API["API: commitments · pools · evidence<br/>governance · billing · wallet · stream"]
        ENG["TS protocol engine<br/>state machine · waterfall · RBAC"]
        UI --> API --> ENG
        ENG --> DB[("JSON state .data/<br/>Postgres projection reserved")]
    end
    ENG -.->|"off-chain projection of<br/>the same lifecycle"| CB
    CB -->|"build + submit txs"| W{"Wallet (CIP-30)"}
    DEV["devnet/ — Yaci DevKit<br/>local chain + faucet"] -.->|"INDEXER_URL"| CB
    ENG -.->|"mode: simulated today;<br/>Koios preprod adapter"| CHAIN[("Cardano preprod<br/>NOT deployed yet")]
    VAL -.->|"reference scripts pending<br/>deployment — DEPLOYMENT.md"| CHAIN
```

## Quickstart

### Prerequisites (pinned versions — see [Pinned versions](#pinned-versions))

| Tool | Version used | Notes |
|---|---|---|
| Node.js + npm | Node 22 LTS (CI); verified on Node v26.7.0 / npm 11.19.0 | `off-chain/` and `rhestra/` |
| `just` | 1.58.0 | Task runner for every component |
| `aiken` | v1.1.24 (`+bacbeb3` build) | `on-chain/aiken.toml` pins compiler v1.1.24, Plutus v3, stdlib v4.0.0 |
| `cardano-init` | 0.6.1 (generation only) | Only needed to re-scaffold; see Provenance |
| Docker | optional | Only for `docker-compose.yml` infra (Postgres/Redis). **Not** needed for the Yaci devnet (npm CLI runs natively on Linux/macOS; it refuses win32 — use WSL Ubuntu on Windows, see below) |

Windows note (measured on this project): the Yaci devnet runs in **WSL
Ubuntu** (systemd enabled). If `dockerd` dies with `networks have same bridge
name (docker0)`, start it once with
`dockerd --storage-driver=vfs --bridge=none --iptables=false --ip6tables=false`
(`docker ps` exits 0), install `npm i -g @bloxbean/yaci-devkit@0.12`, copy
`devnet/` + `blueprint/` to a Linux path, strip CR line endings, and run
`CARDANO_INIT_REQUIRE_DEVNET=1 sh scripts/devnet-test.sh`.

### Run it

```bash
cp .env.example .env          # placeholders only; fill in locally, never commit
just build                    # aiken build → blueprint, then MeshJS build (tsc)
just test                     # blueprint → aiken checks → off-chain tests → devnet e2e
just frontend                 # Next.js dev server on http://localhost:3000
```

Component recipes (bare `just` lists all):

```bash
just build-on-chain   # Aiken build (writes blueprint/plutus.json)
just test-on-chain    # aiken check — validator unit/property tests
just build-off-chain  # MeshJS builders (bundles blueprint, then tsc)
just test-off-chain   # builders vitest suite (integration test self-skips w/o devnet)
just test-integration # Yaci DevKit ephemeral devnet + smoke test (Linux/macOS/WSL)
just build-app        # Next.js production build (rhestra/)
just test-app         # app vitest suite (waterfall/refund/transition + adapters)
just frontend         # app dev server  ·  just start: production server
just verify           # scripts/verify_production.mjs + verify_protocol.mjs (see caveat)
just -f devnet/Justfile dev   # persistent local devnet; writes connection details to .env
```

First run: `npm ci` inside `rhestra/` and/or `off-chain/` (CI does this; local
`just` recipes assume dependencies are installed).

## Repository layout

```
rhestra-final/
├── Justfile                  # cardano-init aggregates + Rhestra app recipes (build-app/test-app/…)
├── on-chain/                 # Aiken: validators/commitment.ak, validators/giftcard.ak, lib/protocol.ak
├── blueprint/plutus.json     # CIP-57 blueprint (rebuild: just build-on-chain)
├── off-chain/                # MeshJS builders: src/commitment*.ts, contract.ts; scripts/ (bundle, deploy)
├── devnet/                   # Yaci DevKit: Justfile, integration.test.mjs, scripts/devnet-test.sh
├── rhestra/                  # Next.js app: src/app (19 routes), src/server (protocol engine), tests/
├── spec/                     # protocol spec (giftcard sample spec from the scaffold)
├── docs/                     # RESEARCH.md, IMPLEMENTATION-PLAN.md
├── AUDIT-REPORT.md           # production audit, hardening log, activation sync notes
├── DEPLOYMENT.md             # preprod deployment manifest + exact blockers (read before claiming deployment)
├── docker-compose.yml        # Postgres 16 + Redis 7 (projection/coordination infra, localhost-bound)
├── .github/workflows/        # ci.yml (GitHub-hosted) · deploy.yml (self-hosted VPS runner only)
└── LICENSE · .env.example
```

## Contracts / script manifest

**Preprod status: NOT deployed.** No script addresses or policy IDs exist to
list — [DEPLOYMENT.md](DEPLOYMENT.md) is the manifest of record: it documents
the credential gate (verified live: `--submit` refuses with exit 2 and sends
nothing), the resolved genesis-parameter trap
(`PREPROD_SYSTEM_START_MS=1655683200000`, `PREPROD_SLOT_LENGTH_MS=1000`), and
the exact owner inputs required (Koios/Demeter key + faucet-funded wallet
≥ ~25 ADA). Do not cite any Rhestra script address as deployed until that
file records transaction hashes.

Blueprint validators (from `blueprint/plutus.json`, sha256 `d11f269a…`):

| Blueprint title | Kind | Origin |
|---|---|---|
| `commitment.commitment.spend` | spend | Rhestra commitment lifecycle + waterfall |
| `commitment.commitment.else` | else (always-fail) | generated sibling of the above |
| `giftcard.gift_card.mint` / `.else` | mint | cardano-init scaffold sample (retained) |
| `giftcard.redeem.spend` / `.else` | spend | cardano-init scaffold sample (retained) |

Dry-run deployment (no keys, writes nothing) is available today:
`node off-chain/scripts/deploy-preprod.mjs` prints the 6-entry manifest with
derived script hashes.

## Test evidence

Fresh runs on the development host (Windows 11 + WSL Ubuntu for the devnet),
2026-12-11, from this tree:

| Check | Command | Result |
|---|---|---|
| Aiken validators | `just test-on-chain` (`aiken check`) | **41 checks, 0 errors, 0 warnings** |
| Blueprint reproducibility | `just build` then compare | regenerates **byte-identical** (sha256 `d11f269aac8a22ddd…`) |
| Off-chain builders | `npm test` in `off-chain/` | **15 passed, 1 skipped** (contract integration self-skips without a devnet) |
| App unit tests | `just test-app` (vitest) | **20 passed** (waterfall conservation, refunds, transition matrix, adapters) |
| App production build | `just build-app` | **pass** |
| Yaci DevKit devnet e2e | `CARDANO_INIT_REQUIRE_DEVNET=1 sh scripts/devnet-test.sh` (WSL) | **pass** — indexer at height 34, 6 blueprint validators loaded, faucet top-up confirmed |
| Production/protocol verify scripts | `just verify` | **ALL PASS / 48 PASS** per [AUDIT-REPORT.md](AUDIT-REPORT.md) §5 — ⚠ **fresh-state caveat:** both suites share one mutable state file and the in-memory rate limiter; stop the server, delete `rhestra/.data`, restart, and run one suite at a time, or they fail spuriously |

CI (`.github/workflows/ci.yml`) re-runs the app build/tests, the Aiken checks
(with byte-identical-blueprint gate), the off-chain suite, and the Linux
devnet integration on every push/PR.

## Security status

- **Unaudited. No audit is claimed** for the Aiken validators, the MeshJS
  builders, or any ContractsLibrary contract (none is integrated; RESEARCH.md
  §2.2 records that catalog contracts are preview/ready-to-audit, not audited).
- **Trust assumptions (v1, disclosed):** oracle/arbitrator act as single
  operator hot keys (IMPLEMENTATION-PLAN D4); multisig custody is a later
  hardening phase. The app's JSON state file is a local-dev adapter;
  Postgres/Redis projections are reserved, not yet the system of record.
- App hardening in place (AUDIT-REPORT §4): per-request-nonce CSP + HSTS +
  frame denial, signed sessions with fail-fast weak-secret refusal in
  production, idempotency keys, RBAC with cross-org blocks, throttled
  rate-limit logging, corrupt-state backup before reseed.
- No secrets in this repo: `.env` files, mnemonics, and keys are gitignored;
  only `.env.example` placeholders ship. Deployment credentials are supplied
  by the owner at deploy time (DEPLOYMENT.md), never committed.
- Responsible disclosure: <!-- OWNER-TO-FILL: security contact email / disclosure policy URL -->

## Commercial model

Two revenue layers, both implemented in `rhestra/src/server/payments/` plus
the on-chain datum (fee fields are part of `CommitmentDatum`):

1. **Usage-based protocol fees** — the core revenue model. Commitment
   origination/settlement economics (e.g. `originationFeeBps`) are carried in
   the datum/redeemer and enforced by the validator + engine waterfall math.
2. **Subscriptions** (Paystack; sandbox-honest — returns 503 without keys,
   HMAC-verified webhooks): Community **$0** (public markets, read-only
   registries) · Professional **$49/mo** (portfolio tools, Risk Observatory,
   Developer Gateway API) · Business **$299/mo** (treasury workflows, priority
   settlement orchestration, signed webhooks) · Institutional **negotiated**
   (dedicated liquidity, SLAs).

Honest profitability note: the protocol is **pre-revenue and not deployed**;
prices are proposals, not validated willingness-to-pay (code comment in
`payments/index.ts`). Near-term costs are minimal (testnet ADA from the
faucet/free tiers; a single small VPS for the app), so the model turns
cash-positive at the first paid Business/Institutional subscription — but no
revenue is claimed today.

## Deployment

- **Chain contracts:** not deployed. Follow [DEPLOYMENT.md](DEPLOYMENT.md);
  when the owner supplies the Koios/Demeter key + funded wallet, the gated
  `node off-chain/scripts/deploy-preprod.mjs --submit` path deploys reference
  scripts and records addresses/tx hashes there.
- **Frontend (VPS):** `.github/workflows/deploy.yml` deploys **only** on a
  self-hosted runner bearing labels `[self-hosted, linux, rhestra]` (never
  GitHub-hosted), only on `workflow_dispatch` (type `DEPLOY`) or `v*` tags,
  behind the protected `production` environment. It builds the app, rsyncs to
  `$RHESTRA_DEPLOY_PATH` (default `/opt/rhestra`), brings up the compose
  infra, and restarts the operator-installed `rhestra` systemd unit. Runner
  registration itself is the VPS operator's separate task.

## Pinned versions

| Component | Pinned / verified version |
|---|---|
| Aiken compiler | **v1.1.24** (`aiken.toml`: `compiler = "v1.1.24"`, Plutus v3, stdlib `aiken-lang/stdlib v4.0.0`) |
| cardano-init (scaffold generation) | **0.6.1** — `cardano-init --name rhestra --on-chain aiken --off-chain meshjs --devnet yaci` |
| just | **1.58.0** |
| Node.js | 22 LTS in CI; verified locally on v26.7.0 (npm 11.19.0) |
| Yaci DevKit | **@bloxbean/yaci-devkit 0.12** |
| Blueprint | CIP-57, sha256 `d11f269aac8a22ddbbbe21ac766bc8cd45a1e85545e4198f50e8455a2110e4cc` |

## Provenance (history note for judges)

This is a **fresh public repo** created for hackathon compliance
(IMPLEMENTATION-PLAN D1a/c + D2), not a rewrite of earlier history:

- Commit 1 (`9957ef7`) *“Initial commit — cardano-init scaffold (rhestra)”* is
  the cardano-init generator output — the shape the hackathon first-commit
  rule requires. (The scaffold tree itself carried no `.git`; the initial
  commit was created from that tree minus build artifacts and the
  placeholder-only root `.env`, as recorded in the commit body.)
- Commit 2 onward (*“Rhestra commitment protocol: app, validators, builders”*)
  overlays the canonical Rhestra app, validators, and builders. Canonical
  on-chain/off-chain files were sha256-verified identical to the scaffold's
  post-F1/F2 sync copies before overlay.
- The earlier canonical repo's history (first commit `df13d40`, not
  cardano-init output) is **superseded and disclosed here**, per
  AUDIT-REPORT §3/§7 — not silently rewritten. Full generation details:
  [SCAFFOLD-REPORT.md](SCAFFOLD-REPORT.md).

## Team

- **Otema Okot Araa Andrew** (`BROCKUGANDA`) — repository author (verified via
  GitHub profile and git commit authorship).
- <!-- OWNER-TO-FILL: contributor list with GitHub handles/roles -->
- <!-- OWNER-TO-FILL: contact email(s) for team/business enquiries -->

## License

Apache License 2.0 — see [LICENSE](LICENSE). Commercial use, modification,
and redistribution are permitted, including a patent grant from contributors
(Apache-2.0 §3). Third-party components retain their own licenses (e.g.
Aiken stdlib and MeshJS are Apache-2.0; Next.js is MIT); dependency licenses
apply to those packages, not to this grant.

---

<details>
<summary>cardano-init scaffold notes (preserved from the generated README)</summary>

```
rhestra/
├── Justfile                    # Task orchestration
├── AGENTS.md                   # Guidance for AI coding agents (CLAUDE.md imports it)
├── on-chain/                   # Aiken
├── off-chain/                  # MeshJS (TypeScript)
├── devnet/                     # Yaci DevKit (TypeScript)
├── blueprint/                  # CIP-57 Plutus blueprint (drop or build plutus.json here)
├── spec/                       # Protocol specification (plain Markdown)
└── README.md
```

`build`, `test`, and `clean` run from the top level. Components may also expose
a long-running `dev` (watch mode, devnet, REPL) — check with
`just -f <dir>/Justfile --list`. When a component provisions a local devnet,
its `dev` writes connection details into `.env` and off-chain consumers connect
automatically; empty `.env` values fall back to a public provider (needs
`DEMETER_API_KEY`). The active network is the single `CARDANO_NETWORK` variable
in `.env` — this project was generated for **preview**; set it to `preprod` or
`mainnet` (with a provider key for that network) to retarget.

</details>
