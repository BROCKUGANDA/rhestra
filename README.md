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

> **Status, stated plainly:** reference scripts are **deployed to Cardano
> preprod** (2026-12-11; tx hashes/blocks/script addresses in
> [DEPLOYMENT.md](DEPLOYMENT.md)) and a full commitment lifecycle **settled
> on-chain** (execute-settle block 5516537). Two earlier E2E commitments
> (15 ADA each) **remain locked in Settling** — min-UTxO payout guard;
> disclosed in [off-chain/E2E-REPORT.md](off-chain/E2E-REPORT.md) §9, not
> hidden. The frontend is live at
> [rhestra.aiazimara.com](https://rhestra.aiazimara.com). Validators and
> builders remain **unaudited** — a settled preprod run demonstrates
> behavior, not safety; no audit is claimed. The app still labels its chain
> honestly (`simulated` unless a Koios preprod key /
> `RHESTRA_CHAIN_MODE=preprod` selects the live-read adapter).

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
    ENG -.->|"mode: simulated unless<br/>Koios preprod adapter"| CHAIN[("Cardano preprod<br/>DEPLOYED 2026-12-11")]
    VAL -.->|"reference scripts live<br/>(blocks 5516429–5516434)"| CHAIN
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

**Preprod status: DEPLOYED (2026-12-11).** [DEPLOYMENT.md](DEPLOYMENT.md)
("Update 2026-12-11 (fourth)") is the manifest of record. Deployed
reference scripts (deployer wallet, verified via Koios `tx_info`):

| Validator | Script hash | Script address | Tx hash | Block |
|---|---|---|---|---|
| `commitment.commitment.spend` (parameterised) | `eb354e6c…57bb3c3` | `addr_test1wr4n2nnve9s4tkh2glju3n946f2q8kmrsunvjah7u4am8scv5qd6d` | `9ad58e4848369ff0ea76b80bf06f992c64f5db3358cc3726ce39874eb25b3714` | 5516429 |
| `giftcard.gift_card.mint` (raw) | `a8df9ca1…4d85b` | `addr_test1wz5dl89p0zyc8k8tj6mftxeg74jd9sg96angd79geu3askc70zz9s` | `57758023ecfc07edee3d1f5ff29a3a59b697b96ac1a057fa7738927443c4dc48` | 5516432 |
| `giftcard.redeem.spend` (raw) | `384477cc…00bad793` | `addr_test1wquyga7vu2d0n2zr45e2uu85yslcr6mr8yrw4vapqzad0ycae9vag` | `a9b155b5764c2561889c2f9e88465f616ef6d68628a8c87205ff84cbe910ca1d` | 5516434 |

Full lifecycle settled on-chain (run 3: execute-settle
`fad1dd0f30d1635ba6bed685020c63a68c3acfc1f9072b091417c42a78c748ff`,
block 5516537; principal 4+6 ADA, yield 1+1.5 ADA, collateral 5 ADA —
E2E-REPORT §9). **Disclosure:** E2E runs 1–2 (15 ADA each) remain locked
in `Settling` at the script address — their fee/yield payout lines fell
below ledger min-UTxO and the builder correctly refused; recovery needs a
director decision (builder/validator change), not attempted. Script
fixes that unblocked deployment (deploy script only, no validator logic
changed): Demeter host `demeter.run` → `dmtr.host`
(`<key>.cardano-preprod.blockfrost-m1.dmtr.host`) and stale Mesh v1 fluent
builder calls replaced with the Mesh 2.0.1 v2 parts API. Genesis params
applied: `PREPROD_SYSTEM_START_MS=1655683200000`,
`PREPROD_SLOT_LENGTH_MS=1000`. Contracts remain **unaudited**.

Blueprint validators (from `blueprint/plutus.json`, sha256 `d11f269a…`):

| Blueprint title | Kind | Origin |
|---|---|---|
| `commitment.commitment.spend` | spend | Rhestra commitment lifecycle + waterfall |
| `commitment.commitment.else` | else (always-fail) | generated sibling of the above |
| `giftcard.gift_card.mint` / `.else` | mint | cardano-init scaffold sample (retained) |
| `giftcard.redeem.spend` / `.else` | spend | cardano-init scaffold sample (retained) |

Re-running the deploy script is credential-gated and idempotent-safe by
process: `node off-chain/scripts/deploy-preprod.mjs` prints the manifest
dry-run (writes nothing); `--submit` requires the owner key + funded
wallet (see DEPLOYMENT.md).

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

Honest profitability note: deployed to **preprod testnet only** and
**pre-revenue** — no mainnet revenue exists yet; prices are proposals,
not validated willingness-to-pay (code comment in `payments/index.ts`).
Near-term costs are minimal (testnet ADA; a single small VPS — the app is
live at rhestra.aiazimara.com), so the model turns cash-positive at the
first paid Business/Institutional subscription once mainnet deployment
is decided.

## Deployment

- **Chain contracts: DEPLOYED to preprod** 2026-12-11 (reference scripts,
  blocks 5516429/5516432/5516434; lifecycle settled block 5516537) —
  see the manifest table above and [DEPLOYMENT.md](DEPLOYMENT.md).
  Runs 1–2 remain locked in Settling (disclosed there + E2E-REPORT §9).
- **Frontend:** live at [rhestra.aiazimara.com](https://rhestra.aiazimara.com)
  (VPS compose + edge; canonical `docs/DOMAIN-DEPLOYMENT.md`). The
  GitHub self-hosted workflow below is the reproducible redeploy path.
- **Frontend (VPS) workflow:** `.github/workflows/deploy.yml` deploys **only** on a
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

- **Otema Okot Araa Andrew** (`BROCKUGANDA`) — repository author, CEO &
  Technical Founder, AI AZIMARA (verified 2026-12-11 via GitHub profile
  `api.github.com/users/BROCKUGANDA` and git commit authorship; sole
  author in this repo's history). Public profile: https://aiazimara.com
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
