# RHESTRA — Production Audit & Hardening Report

Date: 2026-12-10 · Scope: `C:/RHESTRA` (app in `rhestra/`)
Method: inventory → baseline build/E2E → code audit vs the master spec →
hardening edits → fresh-state re-verification. No fabricated compliance:
items that cannot be retro-fixed are labelled as such.

## 1. What exists (verified working)

- **Frontend**: Next.js 15 app, 19 routes (site, auth, 13 console modules,
  API routes for commitments/pools/evidence/governance/billing/wallet/
  streaming/openapi/health). Production build passes.
- **Off-chain protocol engine** (`src/server/`): commitments lifecycle with
  explicit transition matrix (`src/lib/protocol/types.ts`), settlement
  waterfall (`waterfall.ts`), RBAC (`rbac.ts`/`authz.ts`), signed sessions,
  idempotency keys, sliding-window rate limiting, evidence hashing,
  Paystack payments (sandbox-honest: 503 without keys, HMAC webhooks),
  intelligence endpoints, SSE stream.
- **Design system**: named Obsidian tokens, Sora/Inter/IBM Plex Mono/
  Instrument Serif via Fontsource, custom glyphs, 3D graph components
  (React Three Fiber present in devDeps; verify in `src/components/three`).
- **Security headers**: CSP with per-request nonce + strict-dynamic, HSTS,
  X-Frame DENY, nosniff, Referrer-Policy — verified live via curl.
- **Persistence**: JSON state file (`.data/rhestra-state.json`) with atomic
  rename writes and structural validation on load.

## 2. Baseline (before fixes)

- `npm run build`: **pass**
- `scripts/verify_production.mjs` (fresh state): **ALL PASS**
- `scripts/verify_protocol.mjs` (fresh state): **48 PASS / 0 FAIL**
- Same suites against shared/dirty state fail spuriously (dispute journey
  assumes pristine seed; rate-limiter buckets persist across suites) — a
  test-isolation hazard, not an engine bug: CM-MWANGA1 was already
  `refunded` by a prior run. Always verify from a fresh `.data`.
- No unit tests existed in-repo; the two verify scripts were the only suite
  and were not wired into `package.json`.

## 3. Critical spec gaps (NOT fixed — cannot be faked)

| Spec requirement | Reality |
| --- | --- |
| cardano-init generated first commit, public GitHub repo created after 2026-12-10 12:00 UTC | **Failed.** First commit `df13d40` "Initial commit" (3 files) is not cardano-init output; no git remote exists. Retro-fixing requires history rewrite + repo creation — an owner decision, not done here. |
| Aiken validators (8 custom validators) | **Absent.** No `aiken.toml`, no contracts. All invariants currently enforced off-chain in TypeScript. |
| MeshJS builders + CIP-30 wallet tx signing | **Absent** as real deps (MeshJS appears only in a documentation snippet). Wallet flow is a simulated failure-mode harness. |
| Yaci DevKit devnet E2E | **Absent.** |
| ContractsLibrary integration | **Absent** (no dependency, no attribution docs). |
| Preprod deployment + script addresses/policy IDs manifest | **Absent.** Chain is a simulator (`ChainSim`, preprod-shaped slots/blocks). |
| PostgreSQL + Redis projections | **Absent.** JSON file store + in-memory rate limiter. Root `.env` `DATABASE_URL` is not read by the app (documented in `.env.example` as reserved). |
| `just build` / `just test` (cardano-init) | `justfile` added for the app surface honestly (frontend/build/test/verify); the cardano-init recipes do not exist because the scaffold does not exist. |

Until the Aiken layer exists, RHESTRA must be described as an **off-chain
protocol prototype with a simulated chain**, not a deployed Cardano
protocol. The UI now labels the simulated chain (see §4).

## 4. Defects found and fixed

1. **Simulated chain presented without a label.** AppShell header showed
   slot/block/epoch from `ChainSim` with no disclosure (spec §15 forbids
   simulated data presented as real). `ChainState` gained
   `mode: "simulated"`, snapshot sets it, header now renders a
   "Simulated chain" chip.
2. **Corrupt state file silently reseeded** (data loss without trace).
   `store.ts` now backs the corrupt file up to
   `rhestra-state.json.corrupt-<ts>` and logs the error before reseeding.
3. **Rate-limiter log flooding** (one warn line per rejected request —
   log-amplification DoS). Now throttled to one line per key per 60 s.
4. **Weak session secret handling.** Production accepted the literal dev
   default (`rhestra-dev-session-secret`) and the ephemeral fallback was
   predictable (`dev-only-${pid}-${Date.now()}`). Now: production refuses
   the dev default or any secret < 32 chars (fail-fast, verified: boots to
   500 with explicit error on first request), and the ephemeral fallback
   uses WebCrypto `getRandomValues` (edge-safe; `node:crypto` breaks the
   middleware bundle).
5. **No in-repo tests.** Added Vitest unit suite (`rhestra/tests/`):
   waterfall conservation (full + partial repayment), pro-rata refund
   split conservation, transition-matrix uniqueness/terminality/dispute
   path. Wired `npm test` + `just test`.
6. **Missing production essentials.** Added `rhestra/.env.example`
   (every variable actually read: `NODE_ENV`, `NEXT_PUBLIC_SITE_URL`,
   `SESSION_SECRET`, `PAYSTACK_SECRET_KEY`, `BF_PREPROD_KEY`,
   `RHESTRA_CONTACT_EMAIL`, plus the `DATABASE_URL` reserved-note) and a
   root `justfile` (`frontend`, `build`, `test`, `start`, `verify`).

## 5. Verification after fixes (fresh state each run)

- `npx vitest run`: **5 passed**
- `npm run build`: **pass**
- `scripts/verify_production.mjs`: **ALL PRODUCTION CHECKS PASS**
  (incl. dispute→recovery→refund journey, waterfall conservation,
  idempotent replay, RBAC cross-org block, Paystack honest 503, rate limit)
- `scripts/verify_protocol.mjs`: **48 PASS / 0 FAIL**
- Fail-fast: `SESSION_SECRET=rhestra-dev-session-secret` in production →
  explicit config error (500 on first request, server log names the cause);
  strong secret → boots and serves.

Run order matters: the two verify scripts share one mutable state file and
one in-memory rate limiter. Reset between them:
stop server → `rm -rf rhestra/.data` → restart → run one suite.

## 6. Files changed

- `rhestra/src/lib/protocol/types.ts` — `ChainState.mode`
- `rhestra/src/server/chain.ts` — snapshot `mode: "simulated"`
- `rhestra/src/components/AppShell.tsx` — simulated-chain chip
- `rhestra/src/server/store.ts` — corrupt-file backup before reseed
- `rhestra/src/server/rate-limit.ts` — log throttling
- `rhestra/src/server/config.ts` — strong-secret enforcement, WebCrypto fallback
- `rhestra/package.json` / `package-lock.json` — vitest devDep + `test` script
- New: `rhestra/.env.example`, `rhestra/vitest.config.ts`,
  `rhestra/tests/protocol.test.ts`, `justfile`, `AUDIT-REPORT.md`

## 7. Recommended next milestones (in dependency order)

1. **Compliance decision**: create the public GitHub repo and either accept
   the current history (first-commit rule already missed) or regenerate via
   cardano-init and port the app — owner call; do not rewrite history
   silently.
2. **Aiken validators** for commitment lifecycle + settlement waterfall
   first (one complete lifecycle), with adversarial tests per validator;
   keep the TS engine as the off-chain builder/projection.
3. **MeshJS builders + CIP-30** wallet signing against the Aiken blueprint;
   Yaci DevKit E2E replacing parts of the verify scripts.
4. **Live adapter**: Blockfrost/Koios behind `adapter.ts` (env
   `BF_PREPROD_KEY` already reserved), flipping `mode` to `"preprod"` only
   when reads come from chain.
5. **Postgres projection + Redis rate limiting** behind the existing
   interfaces; JSON store remains the local-dev adapter.

---

## Addendum — 2026-12-10 (on-chain validators landed)

The cardano-init scaffold's on-chain work has been byte-copied into this
repo (scaffold at `C:/Users/HP/rhestra-init/rhestra` untouched):

- `on-chain/` — Aiken project (`aiken.toml`/`aiken.lock`, compiler v1.1.24,
  plutus v3, stdlib v4.0.0): `lib/protocol.ak` (commitment datum/redeemer
  types + waterfall/refund math), `validators/commitment.ak` (1,405 lines;
  full lifecycle publish→fund→prepare→waterfall-settle plus
  expire/dispute/recovery/refund branches), `validators/giftcard.ak`
  (scaffold sample, retained), `lib/helpers.ak`, `VALIDATORS-REPORT.md`.
- `blueprint/plutus.json` — CIP-57 blueprint (6 validators), regenerated
  byte-identical from the canonical location via `just onchain-build`.
- `spec/` — protocol spec (`README.md`, `giftcard.md`).
- Root `justfile` — added `onchain-build` / `onchain-test` (existing app
  recipes unchanged).

Verification from the canonical path: `aiken check` → **36 checks pass,
0 errors, 0 warnings**; `just onchain-test` equivalent. File copies were
sha256-verified against the scaffold.

Still true (no change): validators are **unaudited**; MeshJS builders are
in progress in the scaffold (not yet landed); **no preprod deployment**,
no script-address/policy-ID manifest; **no GitHub remote** and the
first-commit/cardano-init compliance gap in §3 remains unaddressed. The
Next.js app (`rhestra/`) was not modified by this landing.

### Activation sync — 2026-12-10 (F1/F2 fixes landed; preprod pending)

Scaffold F1/F2 fixes re-synced byte-identical (sha256-verified):
`commitment.ak` + regenerated `blueprint/plutus.json` (58,397 bytes;
`protocol.ak` already matched) and the builder fix
(`invalidHereafter = closesSlot + 1`). Canonical verification:
`aiken check` **41 checks, 0 errors**; off-chain vitest **15 passed /
1 skipped** (after re-bundling `blueprint.generated.ts` from the synced
blueprint — stale bundle was the only failure mode); `just
onchain-build` regenerates the blueprint byte-identical
(sha256 `d11f269a…`). MeshJS builders are now landed in `off-chain/`;
still unaudited, still no GitHub remote.

**Preprod deployment (pending owner keys/funding).** Script:
`off-chain/scripts/deploy-preprod.mjs` — loads `../blueprint/plutus.json`
(same pattern as `bundle-blueprint.mjs`), derives each validator's script
hash/address via MeshJS `serializePlutusScript`/`resolvePlutusScriptHash`
(Plutus v3, network id 0), prints a manifest. Dry-run (default) needs no
keys and writes nothing — validated on this host (6 entries: commitment
spend + giftcard mint/redeem `else` duplicates share their code hashes;
all entries shown unparameterised). Submission is gated: only with
`--submit` AND `RHSTRA_PREPROD_MNEMONIC` (or `RHSTRA_PREPROD_WALLET_FILE`)
AND `KOIOS_PREPROD_KEY`/`DEMETER_KEY` does it build+submit
reference-script deployment txs; the `--submit` path is untested (no
funded wallet exists here) and the gate was verified to refuse (exit 2)
with no keys. **Exact owner inputs needed:** (1) Koios preprod key
(`KOIOS_PREPROD_KEY`) or Demeter key; (2) a faucet-funded preprod test
wallet (mnemonic via `RHSTRA_PREPROD_MNEMONIC`, never committed);
(3) preprod genesis parameters for the parameterised commitment
validator — `PREPROD_SYSTEM_START_MS` (genesis system-start, POSIX ms)
and `PREPROD_SLOT_LENGTH_MS` — without which `commitment.spend` deploys
unparameterised and is skipped by the submit path. Until then: **no
preprod deployment, no script addresses live anywhere**.

### Activation attempt — 2026-12-10 (preprod deployment BLOCKED on credentials)

Attempted the gated submission path (`off-chain/scripts/deploy-preprod.mjs
--submit`). **No deployment occurred and no transaction was sent.** The
owner-reported Koios key + wallet are absent from every checked `.env`
(`C:/RHESTRA/.env` holds only `DATABASE_URL`; `rhestra/.env*` do not exist;
examples hold placeholders; no wallet file anywhere in the repo tree). The
gate was re-verified live: exit 2, "missing RHSTRA_PREPROD_MNEMONIC or
RHSTRA_PREPROD_WALLET_FILE, KOIOS_PREPROD_KEY or DEMETER_KEY. Nothing sent."
Credential-free progress: preprod genesis verified via Koios
(`preprod.koios.rest/api/v1/genesis`; `preprod-api.koios.rest` times out
from this host) — operational params `PREPROD_SYSTEM_START_MS=1655683200000`,
`PREPROD_SLOT_LENGTH_MS=1000` (Shelley slot-0 epoch derived from Mesh slot
config and cross-checked against the Koios tip; raw genesis `systemstart`
1654041600 s is the Byron start and would shift deadlines 19 days). Dry-run
with params: `commitment.commitment.spend` hash
`eb354e6cc96155daea47e5c8ccb5d25403db638726c976fee57bb3c3` (≠
unparameterised `a66b4c2d…`). Full blocker report: `DEPLOYMENT.md`;
lifecycle E2E not run, plan + failures: `off-chain/E2E-REPORT.md`.
Validators/builders remain **unaudited**; still no GitHub remote; the §3
first-commit/cardano-init compliance gap remains unaddressed. Unblock =
supply `KOIOS_PREPROD_KEY`/`DEMETER_KEY` + faucet-funded
`RHSTRA_PREPROD_MNEMONIC` wallet (≥ ~25 ADA), then re-run `--submit`.

### Activation attempt 2 — 2026-12-11 (owner token rejected; wallet unfunded)

Owner supplied a single provider token in-chat (shape only: 44-char
single token with `dmtr_`/`apikey` markers — Demeter-branded, not a
mnemonic/`KEY=VALUE`; value never recorded). Probes: Koios preprod
Bearer → 403 `Unauthorized Auth Token…`; Demeter preprod Blockfrost by
all documented header/subdomain methods → 401. Generated deployer wallet
re-queried keyless via Koios → 0 ADA. **Still not deployed; no
transaction submitted; E2E lifecycle not run.** Installed Mesh
`KoiosProvider("preprod")` already targets the reachable
`preprod.koios.rest` host (no code change); the script's Demeter fallback
host is legacy (`demeter.run` vs current `dmtr.host`) — noted, not
changed, since funds/auth block first. No validator/builder logic
changed; no secrets in any report. Unblock: ≥ 25 test ADA to
`addr_test1qrc…manyy6` (see `DEPLOYMENT.md`) + a preprod-authenticating
provider key (owner to confirm Demeter port network/preprod re-copy or
supply a Koios key). Details: `DEPLOYMENT.md`, `off-chain/E2E-REPORT.md` §7.

### Activation attempt 3 — 2026-12-11 (credential placeholder unresolved; wallet funded)

Replacement Demeter credential was delivered to the verifying agent only
as the literal placeholder `$$SEC2$$`; in both the Python-cell and
shell-process-env channels the placeholder reached the interpreter
unsubstituted. Per the stop rule: **no shape classification, no auth
probe, no deploy, no E2E** for this credential — shape class unknown, no
values printed or recorded anywhere. Public keyless re-checks this
session: Koios preprod tip HTTP 200 (epoch 330, abs_slot 141305430,
block 5516403); deployer wallet `address_info` HTTP 200 → balance
10000000000 lovelace = **10,000 ADA** (funding blocker from attempt 2 is
resolved). The conditional `demeter.run` → `dmtr.host` deploy-script host
change was not made (gated on a verified preprod-authenticating key).
**Still not deployed; spend 0.** Sole remaining blocker: director must
re-issue the credential into the runner's actual process environment (or
a mode-600 file outside the repo), then re-run verification → deploy →
E2E. Details: `DEPLOYMENT.md` "Update 2026-12-11 (third)",
`off-chain/E2E-REPORT.md` §8. Validators remain unaudited.

### Activation attempt 4 — 2026-12-11 (credential authenticated; DEPLOYED; lifecycle settled)

Owner re-supplied the Demeter credential in-chat (candidates A/B
parse); written to a mode-600 WSL file outside the repo, values never
printed. **Candidate A authenticated** to the preprod Blockfrost port
via the Demeter-documented Mesh route (key as host label on
`cardano-preprod.blockfrost-m1.dmtr.host`; Mesh `BlockfrostProvider`
base-URL form), confirmed against Koios preprod tip/address data.
All three reference scripts deployed (commitment.spend block 5516429,
giftcard.mint 5516432, giftcard.redeem.spend 5516434 — full hashes in
`DEPLOYMENT.md`), and the full commitment lifecycle settled on-chain
(execute-settle `fad1dd0f…c748ff`, block 5516537; principal/yield/
collateral payouts verified via Koios `tx_info`). Two earlier E2E
attempts remain locked in Settling (15 ADA each) because their
fee/yield payout lines fall below ledger min-UTxO — builder correctly
refused to build; recovery needs a director decision (builder or
validator change), not attempted here. No validator logic changed;
only the deploy script's host string and stale Mesh v1 builder calls
were aligned to the installed Mesh 2.0.1 API. **Contracts and builders
remain unaudited** — this addendum records deployment/lifecycle facts
only and is not a security audit. Details: `DEPLOYMENT.md` "Update
2026-12-11 (fourth)", `off-chain/E2E-REPORT.md` §9.

### Addendum — 2026-12-11 (Settling recovery investigation: permanent lock proven)

The two E2E run-1/run-2 Settling commitments (15 ADA each at the
deployed commitment script address) were investigated for recovery
with offline-only transaction evaluation (mock Mesh harness; nothing
signed/submitted, 0 ADA spent; credential read in-process only, never
recorded). Finding: **no valid settling transaction exists for either
commitment at the deployed script.** The validator requires one
distinct exact-amount payment output per waterfall line with lovelace
≥ 1,000,000 (`commitment.ak:54,151-189`); the asset is ADA so amount ==
lovelace; the live preprod ledger minimum for the output shape is
849,070 lovelace. Run-1 lines 105,000/158,000/237,000 and run-2 lines
500,000/750,000 fall below both bounds. Exact-distinct, merged and
padded constructions were each rejected by the offline evaluator
(ledger minimum / script evaluation failure), and no non-settle
redeemer is reachable from `Settling` (status guards; TS
`TRANSITIONS` agrees). A validator-code change cannot unlock these
UTxOs: only the deployed script hash `eb354e6c…57bb3c3` spends them.
The 30 ADA is permanently locked on preprod; deployer balance
unchanged at 9,915,906,449 lovelace. This is a deployed-byte-code
property recorded for the record, not an audit opinion; validators and
builders remain **unaudited**. Details: `off-chain/E2E-REPORT.md` §10,
`DEPLOYMENT.md` "Update 2026-12-11 (fifth)".

### Addendum — 2026-12-11 (fixed commitment validator redeployed to preprod)

The backend audit's `ExpireUnfunded` collateral-theft fix
(`AUDIT-FIXES-BACKEND.md` finding #1) is now live on-chain: fixed
`commitment.commitment.spend` script hash
`96572ca5e0b8b6f059e0ac6e77d7f04acaa0de10e08ff027766fb55d`
(address `addr_test1wzt9wt99uzutduzeuzkxua7h7p9v4gx7zrsglup8wehm2hgx2l2st`,
ref tx `50688177…6703`, block 5517010) is the CURRENT deployment; the old
`eb354e6c…57bb3c3` script is superseded-vulnerable (the two locked
Settling UTxOs remain there, unaffected). Giftcard mint duplicate ref
deployed (block 5517017); redeem duplicate did not land after bounded
retries (stale-provider spent-input rejections; original ref UTxO
remains valid). Deployer balance 9,915,104,867 lovelace. Details:
`DEPLOYMENT.md` "Update 2026-12-11 (sixth)".

### Addendum — 2026-12-11 (security-review fixes redeployed to preprod)

The five residual-risk fixes from `SECURITY-REVIEW.md` (internal review,
not an audit) are now live on-chain: `commitment.commitment.spend` script
hash `1c7667372a27c2ccf0b12e7a5811ecffb6a929f06c061c39364a8ff3` (address
`addr_test1wqw8veeh9gnu9n8skyh85kq3anlmd2ff7pkqv8pexe9glucyjzava`, ref tx
`9d6102ef…85c3`, block 5517117) is CURRENT; `96572ca5…766fb55d` is
superseded-pre-security-fixes and `eb354e6c…57bb3c3` remains
superseded-vulnerable with its locked 30 ADA unaffected. Giftcard
purposes were not redeployed (commitment-only scope; existing ref UTxOs
remain valid). Deployer balance 9,914,465,310 lovelace. Details:
`DEPLOYMENT.md` "Update 2026-12-11 (seventh)".
