# RHESTRA — cardano-init Scaffold Report

Date: 2026-12-10
Scope: fresh `cardano-init` monorepo generated as sibling to the existing
Next.js app. `C:/RHESTRA/**` was **not modified** (read-only context only:
`C:/RHESTRA/AUDIT-REPORT.md`, `rhestra/src/lib/protocol/types.ts`).
No git commits, no GitHub repo creation, no pushes, no chain submissions,
no faucet requests (other than the devnet-local faucet wait inside
`just test`, which never got a live devnet — see Blockers).

## 0. Location blocker (read first)

The assignment target `C:/rhestra-init` **cannot be created by this
non-elevated Windows token**: creating any entry at the `C:\` root
requires admin, and UAC elevation did not complete in this session.

Evidence (verbatim):

```
$ touch /c/test-write-$$   →  touch: cannot touch '/c/test-write-22148': Permission denied
$ powershell -Command "New-Item -ItemType Directory -Force -Path C:\rhestra-init"
  New-Item: Access to the path 'C:\rhestra-init' is denied.
$ powershell -Command "New-Item -ItemType Junction -Path C:\rhestra-init -Target C:\Users\HP\rhestra-init"
  New-Item: Access to the path 'C:\rhestra-init' is denied.
```

Fallback actually generated (nearest writable path, same layout):

- Intended:  `C:\rhestra-init\` (+ generated `rhestra/` inside it)
- Actual:    `C:\Users\HP\rhestra-init\rhestra\`  ← generated monorepo root
- This report: `C:\Users\HP\rhestra-init\rhestra\SCAFFOLD-REPORT.md`
  (also copied to `C:\Users\HP\rhestra-init\SCAFFOLD-REPORT.md`, mirroring
  the intended `C:/rhestra-init/SCAFFOLD-REPORT.md`)

To land at the intended path, an elevated shell must run once:

```powershell
New-Item -ItemType Directory -Force C:\rhestra-init
Move-Item C:\Users\HP\rhestra-init\rhestra C:\rhestra-init\rhestra
# or re-run the generate command below from C:\rhestra-init
```

Nothing in the generated tree depends on the absolute path (verified:
build output paths are echoed but recipes use relative `../blueprint/`).

## 1. Tooling check + installs (documented means only)

Pre-existing: `node v26.7.0`, `npm 11.19.0`, `cargo 1.100.0`, `rustc 1.100.0`,
`git`, `aiken v1.1.24+bacbeb3` (`C:\Users\HP\.local\bin\aiken.exe`).
Missing at start: `cardano-init`, `just`, `docker`.

Installed during this task:

| Tool | Method (documented) | Result |
|---|---|---|
| `just 1.58.0` | `scoop install just` (main bucket, casey/just release zip) | `just 1.58.0` at `C:\Users\HP\scoop\shims\just.exe` |
| `cardano-init 0.6.1` | Official Windows installer per <https://github.com/input-output-hk/cardano-init/blob/main/docs/user-guide/installation.md>: `powershell -ExecutionPolicy Bypass -c "irm https://github.com/input-output-hk/cardano-init/releases/latest/download/cardano-init-installer.ps1 \| iex"` → `downloading cardano-init 0.6.1 (x86_64-pc-windows-msvc)`, `installing to C:\Users\HP\.cargo\bin`, `everything's installed!` | `cardano-init 0.6.1` |
| `@bloxbean/yaci-devkit@0.12` | `npm install -g @bloxbean/yaci-devkit@0.12` (exactly the version `cardano-init` itself recommends in its DEPS MISSING output) | installed, shim at `C:\Users\HP\scoop\apps\nodejs\current\bin\yaci-devkit.cmd` — **but see Blocker B2: it refuses to run on win32** |
| `docker` | **Not installed.** Per assignment: Docker only if already present. | `docker: command not found` — **Blocker B1** |

Post-install `cardano-init doctor` (run inside generated project):

```
  ╭───────────────────── environment ─────────────────────╮
  │  os          Windows                                  │
  │  installers  cargo, curl, go, npm, powershell, winget │
  │  tooling     aiken, just, node, yaci-devkit           │
  ╰───────────────────────────────────────────────────────╯
  ✔  On-chain:   Aiken
  ✔  Off-chain:  MeshJS
  ✔  Devnet:     Yaci DevKit
   DEPS OK   all required dependencies present
```

## 2. Generation (exact command + output)

Dry-run first (to confirm layout/name semantics), then real run from the
fallback parent `C:\Users\HP\rhestra-init\`:

```bash
cardano-init --name rhestra --on-chain aiken --off-chain meshjs --devnet yaci --dry-run
# → "29 files would be generated." (layout matches §4 below)

cd C:\Users\HP\rhestra-init
cardano-init --name rhestra --on-chain aiken --off-chain meshjs --devnet yaci
```

Verbatim generation output:

```
   CREATED
  ╭─────────────── rhestra ───────────────╮
  │  on-chain   Aiken        · aiken      │
  │  off-chain  MeshJS       · typescript │
  │  devnet     Yaci DevKit  · typescript │
  │  network    preview                   │
  │  spec       yes                       │
  ╰───────────────────────────────────────╯

   DEPS MISSING   install the required dependencies below

  ✘ yaci-devkit  not installed — install with any of:
      npm install -g @bloxbean/yaci-devkit@0.12  recommended
      docs: https://devkit.yaci.xyz

  Next steps ─────────────────────────────────
    → cd rhestra
    # install or upgrade the dependencies listed above, then:
    → just build
```

Exit code 0. No interactive prompts appeared (all roles given on the CLI).
No generated source was edited to make build/test pass (see §3 note).

## 3. Build / test results (verbatim tails)

### `just build` — PASS (exit 0)

```
▶ on-chain · building · Aiken
    Compiling rhestra/on-chain 0.0.0 (C:\Users\HP\rhestra-init\rhestra\on-chain)
    Resolving dependencies
    Resolving rhestra/on-chain
      Fetched 1 package in 0.14s from cache
    Compiling aiken-lang/stdlib v4.0.0 (C:\Users\HP\rhestra-init\rhestra\on-chain\build\packages\aiken-lang-stdlib)
   Generating project's blueprint (C:\Users\HP\rhestra-init\rhestra\on-chain\plutus.json)
      Summary 0 errors, 0 warnings
▶ off-chain · building · MeshJS

added 227 packages in 1m
Bundled 4 validators from blueprint.
✓ Build complete
BUILD_EXIT:0
```

### `just test` — FAIL (exit 1), solely at the devnet stage

`test = build-on-chain → test-on-chain → test-off-chain → test-integration`.
On-chain and off-chain stages pass; the Yaci devnet stage fails (B1+B2):

```
▶ on-chain · testing · Aiken
    Compiling rhestra/on-chain 0.0.0 (C:\Users\HP\rhestra-init\rhestra\on-chain)
    Compiling aiken-lang/stdlib v4.0.0 (C:\Users\HP\rhestra-init\rhestra\on-chain\build\packages\aiken-lang-stdlib)
   Collecting all tests scenarios across all modules
      Testing ...
{ "seed": 3114557576, "summary": { "total": 5, "passed": 5, "failed": 0,
  "kind": { "unit": 5, "property": 0 } }, "modules": [ { "name": "giftcard", ... } ] }
      Summary 5 checks, 0 errors, 0 warnings
▶ off-chain · testing · MeshJS
Bundled 4 validators from blueprint.
 RUN  v2.1.9 C:/Users/HP/rhestra-init/rhestra/off-chain
 ✓ src/contract.test.ts (2 tests) 48ms
 ↓ src/contract.integration.test.ts (1 test | 1 skipped)
 Test Files  1 passed | 1 skipped (2)
      Tests  2 passed | 1 skipped (3)
▶ devnet · integration test · Yaci DevKit
Starting ephemeral Yaci devnet (logs: .yaci-devnet.log) ...
Waiting for the devnet node, indexer and faucet (up to 150s) ...
timed out waiting for the devnet node and indexer
✗ Devnet did not become ready.
Recent devnet log:
Unsupported platform: win32
Tearing down the ephemeral devnet ...
ps: unknown option -- A
Try `ps --help' for more information.
error: recipe `test` failed on line 28 with exit code 1
error: recipe `test-integration` failed on line 34 with exit code 1
TEST_EXIT:1
```

Isolated re-runs to separate the stages (both exit 0):

- `just test-on-chain` → `Summary 5 checks, 0 errors, 0 warnings`, `ONCHAIN_EXIT:0`
- `just test-off-chain` → `Test Files 1 passed | 1 skipped (2)`, `Tests 2 passed | 1 skipped (3)`, `OFFCHAIN_EXIT:0`

**No generated source was modified.** The only changes made to the
environment were tool installs (§1). The devnet failure is environmental
(platform + Docker), not a source defect; the `ps: unknown option -- A`
line is a Windows-host portability wart in the generated teardown path,
observed but not patched (out of scope: fix tooling, not generated source).

## 4. Generated monorepo inventory

Root: `rhestra/` (depth ≤3, excluding `node_modules/`, `.git/`, `on-chain/build/` internals):

```
rhestra/
├── .env                      # CARDANO_NETWORK=preview seam (see §5)
├── .gitignore
├── AGENTS.md                         # component contract / golden rules
├── CLAUDE.md                         # imports AGENTS.md
├── Justfile                          # aggregate: build / test / clean
├── README.md
├── SCAFFOLD-REPORT.md                # ← this file (added by scaffold worker)
├── blueprint/
│   └── plutus.json                   # CIP-57, produced by on-chain build (6.4K)
├── on-chain/                         # Aiken (plutus v3)
│   ├── Justfile                      # build: aiken build + cp plutus.json ../blueprint/
│   ├── aiken.toml / aiken.lock
│   ├── plutus.json                   # aiken's own output (6.4K)
│   ├── lib/helpers.ak                # mock inputs/policy id for tests
│   └── validators/giftcard.ak        # gift_card mint policy + redeem spend validator (2 validators, 4 blueprint entries incl. else)
├── off-chain/                        # MeshJS / TypeScript
│   ├── .env.example                  # DEMETER_API_KEY / MNEMONIC (see §5)
│   ├── Justfile                      # build/test/dev/create/redeem/clean
│   ├── package.json / package-lock.json
│   ├── tsconfig.json
│   ├── scripts/bundle-blueprint.mjs  # blueprint → src/blueprint.generated.ts
│   └── src/{contract,node,cli,index}.ts + contract.test.ts + contract.integration.test.ts
├── devnet/                           # Yaci DevKit
│   ├── Justfile                      # build(no-op)/test(ephemeral)/dev(persistent)/clean
│   ├── README.md
│   ├── integration.test.mjs          # dependency-free Node fetch smoke test
│   ├── scripts/{devnet-test.sh,set-env.mjs}
│   └── .yaci-devnet.log              # "Unsupported platform: win32" from failed run
└── spec/{README.md,giftcard.md}      # protocol spec (Markdown, not executed)
```

### Justfile recipes

Top level (`just --list`): `build` (=on+off), `build-on-chain`, `build-off-chain`,
`test` (=build-on-chain, test-on-chain, test-off-chain, test-integration),
`test-on-chain`, `test-off-chain`, `test-integration`, `clean`, `default`.

- `on-chain/`: `build` (`aiken build` + copy blueprint), `test` (`aiken check`), `clean`.
- `off-chain/`: `build` (ts → `dist/`), `test` (vitest), `dev` (status/env check via `npm run start`),
  `create <token> <lovelace>` (`npx tsx src/cli.ts create …`), `redeem <txhash>`, `clean`.
  Note in its Justfile: `@meshsdk/core` is pinned exactly; re-run the devnet
  integration test before bumping (MeshWallet UTxO cache semantics changed 1.9.2→2.x).
- `devnet/`: `build` (no-op message), `test` (self-contained ephemeral devnet
  via `scripts/devnet-test.sh`; per its header, *skips and passes if
  yaci-devkit isn't installed* — here it is installed but can't run on win32,
  so it fails instead), `dev` (persistent `yaci-devkit up --enable-yaci-store`,
  writes `.env` seam), `clean`.

### On-chain (`aiken.toml`)

```toml
name = "rhestra/on-chain"
version = "0.0.0"
compiler = "v1.1.24"
plutus = "v3"
license = "Apache-2.0"
[[dependencies]]
name = "aiken-lang/stdlib"
version = "v4.0.0"
source = "github"
```

Validator stub `on-chain/validators/giftcard.ak`: one-shot mint policy
`gift_card(token_name, utxo_ref)` — `Mint` requires the parameterised UTxO
spent + exactly 1 token; `Burn` requires exactly −1 — plus spending validator
`redeem(token_name, policy_id)` releasing locked assets only when the
matching token is burned. 5 Aiken tests (all pass, §3).
This is the upstream gift-card sample, **not** RHESTRA protocol logic yet.

### Off-chain dependencies (`off-chain/package.json`)

| Dep | Pinned/installed |
|---|---|
| `@meshsdk/core` | **2.0.1 (exact pin)** — lockfile confirms `2.0.1` |
| `typescript` | `^5.0.0` (installed 5.9.3) |
| `vitest` | `^2.0.0` (installed 2.1.9) |
| `tsx` | `^4.0.0` |
| `dotenv` | `^16.4.0` |
| `@types/node` | `^22.0.0` (dev) |

Provider story: **no Blockfrost/Koios SDK deps.** MeshJS `YaciProvider`
when `INDEXER_URL` is set (local devnet), else Demeter's Blockfrost-compatible
API (`DEMETER_API_KEY`, one key per network). That seam lives in
`off-chain/src/node.ts` + root `.env`.

### Blueprint

- Canonical: `blueprint/plutus.json` — CIP-57 JSON, `preamble.plutusVersion: "v3"`,
  `compiler: Aiken v1.1.24+bacbeb3`, title `rhestra/on-chain`, 4 validators:
  `giftcard.gift_card.mint`, `giftcard.gift_card.else`, `giftcard.redeem.spend`,
  `giftcard.redeem.else` (Aiken emits `compiledCode` as a hex string + `hash`).
- `on-chain/plutus.json` is Aiken's direct output; `on-chain/Justfile build`
  copies it to `blueprint/plutus.json`.
- Off-chain consumes it via `scripts/bundle-blueprint.mjs` →
  `off-chain/src/blueprint.generated.ts` (gitignored, regenerated each build/test;
  log line: `Bundled 4 validators from blueprint.`).

### `.env` files

Root `.env` (committed-style seam, no secrets):

```
CARDANO_NETWORK=preview
INDEXER_URL=
INDEXER_PORT=
NODE_SOCKET_PATH=
OGMIOS_URL=
TX_SUBMIT_URL=
DOLOS_GRPC_URL=
CARDANO_NODE_API_URL=
```

`off-chain/.env.example` (copy to gitignored `.env.local`):

```
DEMETER_API_KEY=     # only when NOT using a local devnet
MNEMONIC=            # throwaway test wallet; required in both modes
```

### GitHub Actions

**None generated** (no `.github/` anywhere in the tree). CI must be authored
when the repo is created.

## 5. Blockers

- **B1 — Docker absent.** `docker: command not found`. Per assignment Docker
  was not installed (only-if-present). The Docker distribution of Yaci
  DevKit (`./bin/devkit.sh`) is therefore unavailable, and the
  `devnet/Justfile` header explicitly offers it as the alternative path.
- **B2 — Yaci DevKit npm CLI does not run on native Windows.**
  `yaci-devkit --version` → `Unsupported platform: win32`; `devnet/.yaci-devnet.log`
  contains exactly that line; `just test` devnet stage times out after 150 s
  (“timed out waiting for the devnet node and indexer”) and teardown hits
  `ps: unknown option -- A`. The off-chain integration test stays
  skipped (1 skipped) for the same reason. **Yaci e2e cannot run on this
  host as-is** — it needs Linux/WSL2 or the Docker distribution (B1).
  This is recorded, not faked: no devnet was started, no faucet was called.
- **B3 — Target path `C:\rhestra-init` not creatable without elevation**
  (§0). Tree lives at `C:\Users\HP\rhestra-init\rhestra\` until an elevated
  shell moves/re-generates it.
- Network: **not a blocker** — npm/cargo/scoop/GitHub release downloads all
  succeeded (227-package install, stdlib fetch, installer). No public-network
  or faucet dependency was exercised (`CARDANO_NETWORK=preview` is only the
  generated default label; nothing was submitted anywhere).

## 6. Exact next integration steps (porting RHESTRA in)

Context from `C:/RHESTRA` (read-only): the app currently enforces its whole
protocol off-chain in TypeScript — `rhestra/src/lib/protocol/types.ts`
(10 states `draft…refunded`, 6 actors, 12 redeemers:
`PublishCommitment, FundCommitment, CompleteFunding, PrepareSettlement,
ExecuteWaterfall, ExpireUnfunded, MaturityDefault, RaiseDispute,
ResolveToFulfillment, AuthorizeLateSettlement, AuthorizeRecovery,
ExecuteRefund`; integer base-unit amounts (lovelace / tUSDM base units, no
floats); assets `ada`/`tusdm`, min UTxO 1_000_000 lovelace) — and
`AUDIT-REPORT.md` §3 lists the missing chain layer: 8 custom Aiken validators,
real MeshJS builders + CIP-30 signing, Yaci devnet E2E, ContractsLibrary,
preprod deployment + script-address/policy-ID manifest.

1. **Land the path** (elevated): move `C:\Users\HP\rhestra-init\rhestra`
   to `C:\rhestra-init\rhestra` (or regenerate there), re-run `just build`
   to confirm path-independence. Make this the first commit of the new
   chain repo (the audit §3 gap: first commit must be cardano-init output).
2. **Replace the sample validators**: delete/replace
   `on-chain/validators/giftcard.ak` with the RHESTRA Aiken validators
   implementing the 12-redeemer transition matrix from `types.ts`
   (datum = commitment state/inputs, redeemer constructors named exactly
   as `RedeemerName`); keep `helpers.ak` test-mock pattern; extend
   `spec/giftcard.md` → `spec/` protocol spec for the commitment lifecycle
   before writing validators (spec-first, as generated `AGENTS.md` requires).
3. **Keep the blueprint contract**: `on-chain build` must keep writing
   `blueprint/plutus.json` (CIP-57, plutus v3); off-chain binds only to
   blueprint titles/params (`giftcard.*` → e.g. `commitment.*`), never to
   `on-chain/` source. Regeneration is automatic (`bundle-blueprint.mjs`).
4. **Port builders**: replace `off-chain/src/contract.ts` gift-card
   create/redeem with MeshJS (`@meshsdk/core 2.0.1`, exact pin — heed its
   Justfile warning) tx builders per redeemer, reusing the existing
   TS transition guards in `types.ts`/`waterfall.ts` as the off-chain
   pre-checks, with the Aiken validators as the on-chain authority.
   Integer base units end-to-end (no floats across the seam).
5. **Wire the app honestly**: point `C:/RHESTRA/rhestra` builders at this
   repo's `dist/`/blueprint; keep the `ChainSim` “simulated” labelling until
   a devnet/preprod round-trip actually passes (audit §4.1). Emit a
   script-address/policy-ID manifest from the blueprint for preprod.
6. **Make devnet E2E runnable**: run `just test` on Linux/WSL2 or with the
   Yaci Docker distribution (resolve B1/B2); convert the skipped
   `contract.integration.test.ts` + `devnet/integration.test.mjs` smoke
   test into a real publish→fund→settle→dispute round-trip. Only then drop
   the “simulated chain” label for that environment.
7. **Provider/env**: choose preprod provider — Demeter (default seam,
   `DEMETER_API_KEY`) or add Blockfrost/Koios via `cardano-init add` infra
   role (kupo/ogmios) rather than hand-wiring; set `CARDANO_NETWORK=preprod`
   in root `.env`; never commit `off-chain/.env` (MNEMONIC).
8. **CI/repo**: create the public GitHub repo (owner timing per audit §3),
   add GitHub Actions running `just build` + `just test-on-chain` +
   `just test-off-chain` (devnet job only on a Linux/Docker runner), pin
   `aiken v1.1.24`, `just`, Node per `cardano-init doctor`.
