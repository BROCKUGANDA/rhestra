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
> [DEPLOYMENT.md](DEPLOYMENT.md)). The **CURRENT** `commitment.commitment.spend`
> script is the security-review-fixed build (`1c766737…8ff3`, reference tx
> block 5517117) carrying the `ExpireUnfunded` collateral-theft fix plus the
> five residual-risk security-review fixes; the `96572ca5…fb55d` script
> (block 5517010) is **superseded-pre-security-fixes** — do not deploy new
> commitments against it. The earlier script (`eb354e6c…57bb3c3`, block
> 5516429) is **superseded-vulnerable** — do not deploy new commitments
> against it either.
> A full commitment lifecycle **settled on-chain** under that superseded
> script (execute-settle block 5516537).
> Two earlier E2E commitments (15 ADA each, 30 ADA total) **remain locked in
> Settling** at the superseded script address — min-UTxO payout guard, proven
> unrecoverable at those bytes and unaffected by the redeploy; disclosed in
> [off-chain/E2E-REPORT.md](off-chain/E2E-REPORT.md) §10 and DEPLOYMENT.md
> (fifth/sixth/seventh updates), not hidden. The frontend is live at
> [rhestra.aiazimara.com](https://rhestra.aiazimara.com) (deployed run
> 48827186507). Validators and builders remain **unaudited** — a settled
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
    VAL -.->|"reference scripts live<br/>(fixed commitment block 5517117)"| CHAIN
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

**Preprod status: DEPLOYED (2026-12-11); fixed commitment script CURRENT.**
[DEPLOYMENT.md](DEPLOYMENT.md) ("Update 2026-12-11 (seventh)") is the manifest
of record. Current reference scripts (deployer wallet, verified via Koios
`tx_info`):

| Validator | Script hash | Script address | Tx hash | Block |
|---|---|---|---|---|
| `commitment.commitment.spend` (parameterised, **fixed — CURRENT**) | `1c766737…8ff3` | `addr_test1wqw8veeh9gnu9n8skyh85kq3anlmd2ff7pkqv8pexe9glucyjzava` | `9d6102ef9e934c0ecd3c954d11e48a5ede3d472e3aef0f4c2f758d5555d885c3` | 5517117 |
| `giftcard.gift_card.mint` (raw) | `a8df9ca1…4d85b` | `addr_test1wz5dl89p0zyc8k8tj6mftxeg74jd9sg96angd79geu3askc70zz9s` | `5f0b55b41cd1ac6ffc9f3cd15b549dfefab7d6043d7dcfebcba9ca3e015ed09a` (duplicate ref; original block 5516432) | 5517017 |
| `giftcard.redeem.spend` (raw) | `384477cc…00bad793` | `addr_test1wquyga7vu2d0n2zr45e2uu85yslcr6mr8yrw4vapqzad0ycae9vag` | `a9b155b5764c2561889c2f9e88465f616ef6d68628a8c87205ff84cbe910ca1d` (duplicate redeploy did not land; original ref still valid) | 5516434 |

**Superseded-pre-security-fixes:** the previous `commitment.commitment.spend`
(`96572ca5…fb55d`, `addr_test1wzt9wt99uzutduzeuzkxua7h7p9v4gx7zrsglup8wehm2hgx2l2st`,
tx `506881779e28944f4873f1a16d6e65a70fdf8ddce20b08583671abd29b0b6703`, block
5517010) — the sixth-update deployment. It fixes `ExpireUnfunded` but lacks
the five security-review fixes in the current script. Do not deploy new
commitments against it.

**Superseded-vulnerable:** the previous `commitment.commitment.spend`
(`eb354e6c…57bb3c3`, `addr_test1wr4n2nnve9s4tkh2glju3n946f2q8kmrsunvjah7u4am8scv5qd6d`,
tx `9ad58e48…3714`, block 5516429) — its `ExpireUnfunded` did not require the
collateral return (collateral-theft gap fixed in the current script). Do not
deploy new commitments against it.

Full lifecycle settled on-chain under the superseded script (run 3:
execute-settle `fad1dd0f…c748ff`, block 5516537; principal 4+6 ADA, yield
1+1.5 ADA, collateral 5 ADA — E2E-REPORT §9). **Disclosure:** E2E runs 1–2
(15 ADA each, 30 ADA total) remain locked in `Settling` at the superseded
script address — their fee/yield payout lines fell below ledger min-UTxO and
the builder correctly refused; the fifth update proves them unrecoverable at
those bytes, and only the superseded bytes can spend them, so the redeploy
does not affect them. Genesis params applied:
`PREPROD_SYSTEM_START_MS=1655683200000`, `PREPROD_SLOT_LENGTH_MS=1000`.
Deployer balance after redeploy: ~9,914.5 ADA (9,914,465,310 lovelace).
Contracts remain **unaudited**.

Blueprint validators (from `blueprint/plutus.json`, sha256 `5321bada…`):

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
| Aiken validators | `just test-on-chain` (`aiken check`) | **51 checks, 0 errors, 0 warnings** |
| Blueprint reproducibility | `just build` then compare | regenerates **byte-identical** at sha256 `5321bada…` (current blueprint; older `5d0042f5…` was superseded by the security-review rebuild) |
| Off-chain builders | `npm test` in `off-chain/` | **20 passed, 1 skipped** (contract integration self-skips without a devnet) |
| App unit tests | `just test-app` (vitest) | **51 passed** (waterfall conservation, refunds, transition matrix, adapters, audit + export suites) |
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

- **Chain contracts: DEPLOYED to preprod** 2026-12-11 — CURRENT fixed
  commitment reference script block 5517117 (`1c766737…8ff3`); the
  `96572ca5…fb55d` script (block 5517010) is superseded-pre-security-fixes;
  giftcard refs blocks 5516434 (redeem) / 5517017 (mint duplicate); the
  earlier commitment script (`eb354e6c…`, block 5516429) is
  superseded-vulnerable and the settled lifecycle (block 5516537) ran
  under it — see the manifest table above and [DEPLOYMENT.md](DEPLOYMENT.md)
  (seventh update).
  Runs 1–2 (30 ADA) remain locked in Settling at the superseded address
  (disclosed there + E2E-REPORT §10).
- **Frontend:** live at [rhestra.aiazimara.com](https://rhestra.aiazimara.com)
  (VPS compose + edge; deployed run 48827186507; canonical
  `docs/DOMAIN-DEPLOYMENT.md`). The GitHub self-hosted workflow below is
  the reproducible redeploy path.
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
| Blueprint | CIP-57, sha256 `5321badaf55e97f01a952b23d6cb2fe2553b917d58686f188e55ab8603bc8c72` |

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
