# External contracts catalog — fetch + verification record

Date: 2026-12-12. Index source: https://developers.cardano.org/contracts/
("Cardano Contracts Library" aggregator: 46 contracts, 5 collections —
Basics/Assignments index cross-links every source below). Signature status =
GitHub verified-commit flag on each repo's HEAD at fetch time (`gh api`).
Audit status = searched repo README/docs for "audit" — **no audit found for
any source below** (formal proofs exist only for input-output-hk/contracts-library,
see docs/CONTRACTS-LIBRARY.md). Nothing here is mainnet-approved; preprod
evaluation only until independently audited + built/tested in-tree.

| Source | Purpose | License | HEAD commit (verified?) | Artifacts | Audit |
|---|---|---|---|---|---|
| cardano-foundation/cardano-templates `token-transfer` | Designated receiver withdraws locked native asset | MIT | `cbc86fc5` ✅ valid | Aiken source only (`token-transfer.ak` sha256 `e157bfcf…`); no committed blueprint | none found |
| cardano-templates `decentralized-identity` | SSI ownership + time-limited delegates | MIT | same repo | source only (`identity.ak` `b51a6a11…`) | none found |
| cardano-templates `simple-transfer` | Deposit at script, named receiver withdraws | MIT | same repo | source only (`simple-transfer.ak` `95e4ea7b…`) | none found |
| cardano-templates `simple-wallet` | On-chain wallet: owner payment intents + full withdraw | MIT | same repo | source only (`funds.ak` `3883d0d0…`, `intent.ak` `73f72470…`, `wallet.ak` `42be4be4…`) | none found |
| cardano-templates `atomic-transaction` | Atomic spend+mint in one tx | MIT | same repo | source only (`atomic.ak` `6cf1de34…`) | none found |
| cardano-templates `escrow` | Two-party escrow, both-sign-off complete/cancel | MIT | same repo | source only (`escrow.ak` `9f8ebafd…`) | none found |
| Anastasia-Labs `payment-subscription` | Recurring subscriber→merchant payments (account/payment/service multi-validators) | ⚠️ none declared (API license=null; no LICENSE in root listing) | `b3bbba98` ✅ valid | Aiken sources only (`account-multi-validator.ak` `855cf9b1…`, `payment-multi-validator.ak` `fb866905…`, `service-multi-validator.ak` `17c41b58…`, `always-fails-validator.ak` `c302fe8b…`); Evolution off-chain | none found |
| MeshJS `mesh` `swap` | Two-party asset swap example | Apache-2.0 | `1f362f89` ✅ valid | **blueprints committed** (v1+v2 workspaces) → vendored to `on-chain/contracts-library/plutus.swap.json` | none found |
| eryxcoop `zklogin-aiken` | OpenID zkLogin: ZKP-verified auth, no seed phrase | MIT | `315893c6` ❌ **unsigned** | circom circuits + backend validators (`zk_login.ak` `78bc5fb1…`, `ephemeral_auth.ak` `c12db5dd…`, `types.ak` `e3be04b5…`); needs backend + VK generation | none found (project report PDFs in repo) |
| input-output-hk `contracts-library` | DAO/settings/smart-wallet/vesting/etc. | Apache-2.0 | see CONTRACTS-LIBRARY.md | blueprints committed; vendored smart_wallet+settings | **preview, not audited** (Lean proofs only) |

Mesh-swap hashes (Aiken `hash` field / compiledCode sha256):
v2 `swap.swap.spend` `cbebe37f…` / `e4c0577b…`; v1 `swap.swap` `5db0485a…` / `d7cfeb10…`.

## Adoption mapping for RHESTRA (gated, in priority order)

1. **payment-subscription** — closest to plan billing (on-chain recurring
   payments vs current Paystack off-chain seam). Blockers: no license (get
   permission or reimplement clean-room), no blueprint (needs Aiken build),
   no audit. Do not vendor code until license clarified.
2. **escrow / simple-transfer** — reference patterns only; RHESTRA's own
   commitment validators already implement richer settlement. Compare
   datum/redeemer conventions before borrowing any logic.
3. **simple-wallet** — payment-intent pattern is a good reference for future
   operator-wallet guardrails alongside contracts-library `smart_wallet`.
4. **decentralized-identity / zkLogin** — future orgidentity + social-login
   surface; zkLogin additionally needs unsigned-commit trust decision and
   full circom/backend stack. Not now.
5. **token-transfer / atomic-transaction / swap** — examples/demos; swap
   blueprint vendored for evaluation only.

Gate for any adoption: license confirmed → Aiken build in-tree → script
hashes recomputed for our parameters → unit/adversarial tests → preprod soak
→ external audit before mainnet value.

## Signer verification — supplied multisig JSON (`wn`)

Provided config: `{"types":[2,0],"name":"wn","participants":{…}}` with two
28-byte key hashes (`0f21b552…`, `1e7f93f2…`), both labelled `"aaron"`.

- Format: well-formed hashes (56 hex chars each), distinct keys, same label.
  No matching schema found in `@meshsdk/core` (no `participants` structure in
  dist) — semantics of `types:[2,0]` unconfirmed; likely exported by another
  wallet/multisig tool.
- Verified against the operator wallet (derived live 2026-12-12): deployer
  payment-key hash `f00331a7ccc4a0e0dcc50dfc6358c663edafda314f8f2944a30a4517`,
  stake credential `da0911fd08f705e6d879ef5ec35d12230ec5af02d46a914aec5934d6`.
  **Neither participant hash matches** — this signer config is NOT the
  deployer/operator wallet, and control of the participant keys cannot be
  proven from hashes alone.
- Required to trust it: owner confirms origin + a proof-of-control signature
  (e.g. sign a Koios-style proof message / CIP-8 data signature from each
  participant key). Until then: treat as unverified external multisig config;
  do not wire as an operator signer.
