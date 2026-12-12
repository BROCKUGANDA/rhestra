# ContractsLibrary adoption (IOHK) — provenance and audit status

Date: 2026-12-12. Source: https://github.com/input-output-hk/contracts-library
(pinned clone commit `34747a100eb1be1c0477eec2ff09c2e76b9c614e`, Apache-2.0).

## Audit status — read before deploying anything

Upstream is explicit: **releases are previews until the contracts are audited**
(README + CHANGELOG: “Not audited. This is a preview for evaluation and
testnets.”). What upstream does ship: Aiken sources, specs (`docs/<contract>/spec.md`), off-chain Mesh builders (`@contracts-library/meshjs@next`),
and machine-checked Lean 4 formal proofs **about the specs** in `formal/`.
Formal proofs of spec properties are not a substitute for an external audit
of the Aiken implementation.

Signatures: there are no GitHub releases to verify (releases API 404 on
2026-12-12), so no release-asset signatures exist to check. Source-commit
signatures do: the latest commit touching
`onchain/validators/smart_wallet/smart_wallet.ak` (`e2f24712…`, 2026-11-29)
is GitHub-verified (`verification.verified=true, reason=valid`, checked via
API 2026-12-12).

## Vendored subset (this repo)

`on-chain/contracts-library/plutus.json` = the `smart_wallet/*` and
`settings/*` validators (48 entries) copied verbatim from upstream
`onchain/plutus.json` at the pinned commit, plus `LICENSE` (Apache-2.0).
Integrity anchors (sha256 of compiledCode bytes; Aiken `hash` is the
parameterized-instance hash and varies with parameters such as `seed_utxo`):

| Validator | Aiken hash | compiledCode sha256 |
|---|---|---|
| `settings.settings.spend` | `53144f7b…e12b` | `df151943…9325` |
| `smart_wallet.smart_wallet.spend` | `7e9de60c…800d9` | `476ef50d…03eb` |
| `fee_cap.fee_cap.publish` | `6bc29940…6456` | `923c95e9…91d6` |
| `lovelace_spending_limit…publish` | `23cbb15b…ea8` | `a183963f…bf98` |
| `spending_window…publish` | `9d674b99…b27` | `abaa5af7…e08b` |

(Full hashes/parameters are in the vendored file; parameters for smart_wallet:
`seed_utxo, settings_policy, settings_token_name, wallet_token_name, admin`.)

## Adoption decision for RHESTRA

- **Now (preprod evaluation only):** `smart_wallet` + withdrawal scripts
  (`fee_cap`, `lovelace_spending_limit`, `spending_window`, allow/deny lists)
  are the candidate treasury/operator wallet guardrails when fee revenue
  starts accruing to `RHESTRA_TREASURY_ADDRESS`; `settings` is the candidate
  governance store for protocol fee parameters. RHESTRA's own audited-in-repo
  validators (`commitment`, `giftcard`) remain the production path.
- **Gate before any mainnet use:** upstream external audit published,
  parameterized script hashes recomputed for our exact parameters, adversarial
  tests (`smart_wallet/adversarial.test.ak`) reviewed, and a preprod soak
  with spending limits. Do not deploy these to mainnet on preview status.
- Not adopted now: `dao/*`, `upgradeability/*`, `event_triggered_assets/*`
  (coupon/vault issuance is a possible future gift-card surface — reassess
  after audit), `linear_vesting` (possible provider-yield vesting later).

Related: fee monetization itself (datum-enforced `treasury_pkh`, Paystack
on-ramp seam, settlement off-ramp) is implemented in the app protocol — see
`docs/KEYS-SETUP.md` and `rhestra/.env.example`.
