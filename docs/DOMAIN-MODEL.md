# RHESTRA — Domain Model & Module Inventory

Evidence-based inventory, 2026-12-12. State vocabulary: **implemented** =
working code path in the app; **simulated** = modelled behaviour, disclosed
where the honesty rules require; **adapter-only** = seam/adapter exists, live
backend not configured or not live-verified; **planned** = named follow-up,
not built. App version `0.3.1-hackathon`
(`rhestra/src/lib/protocol/types.ts`, `PROTOCOL_VERSION`).

| Domain | State | Key types / files | Invariants enforced where |
| Identity & sessions | Implemented; demo sessions default-off | `rhestra/src/server/session.ts`, `accounts.ts`, `config.ts`, `app/api/session/route.ts`, `auth/signin`, `auth/signup` | HMAC-signed HttpOnly cookie, 8h, SameSite=Lax, Secure in prod (`rhestra/README.md`); prod refuses dev-default/short secret (`AUDIT-REPORT.md` section 4.4); demo sessions need `RHESTRA_DEMO_SESSIONS=enabled` (`config.ts:76-79`) |
| Commitments (lifecycle) | Implemented (TS engine); on-chain initial lock adapter-only | `lib/protocol/types.ts` (`Commitment`, `TRANSITIONS`, 10 states), `server/engine.ts`, `app/api/commitments/**`; on-chain: `server/chain/publish.ts`, `off-chain/src/commitment.ts` | Transition matrix + actor guards in engine; version nonce per change; on-chain fund branch does NOT re-check publish invariants (`SECURITY-REVIEW.md` residual 1) |
| Liquidity (pools) | Implemented | `Pool`/`Reservation`/`PoolPolicy` in `types.ts`, `server/seed.ts`, `app/api/pools/route.ts` | Pool deployed amounts derived from reservations (seed/engine); reservation status lifecycle repaid/refunded excluded from deployed |
| Settlement (waterfall) | Implemented (TS); on-chain builder in `off-chain/` | `server/waterfall.ts`, `app/api/waterfall/route.ts`, `types.ts` (`WaterfallLine/Result`) | Conservation by construction: sum of lines = repayment + collateral; fee+penalty >10000bps rejected; priority fee, penalty, principal FIFO/pro-rata, yield, collateral, remainder (`rhestra/README.md`, `tests/protocol.test.ts`) |
| Evidence | Implemented | `EvidenceRecord`/`Attestation` in `types.ts`, `app/api/evidence/route.ts` | SHA-256 hash proves publication, not truth (disclosed); attestation status pending/attested/disputed |
| Risk | Implemented (read/analytics over state) | `RiskCategory` in `types.ts`, Risk Observatory (`rhestra/README.md` module table) | Collateral coverage vs `minCollateralRatioBps` param; stress/scenario surfaces are simulations, labelled as such |
| Treasury | Implemented (org view over engine state) | `Organization` in `types.ts`, Treasury Console module | Org-scoped reads via workspace scope; treasury address is a param (`seed.ts` params), on-chain party pkh defaults to operator wallet in publish mapping (`docs/ONCHAIN-PUBLISH.md`) |
| Governance / config | Implemented (engine params); multisig on-chain planned | `ProtocolParams`/`ParamChange` in `types.ts`, `app/api/governance/route.ts`, `seed.ts` params v3 | Param history recorded (e.g. PC-118 settlementFeeBps 30->25); RBAC capability map `lib/protocol/rbac.ts` enforced server-side |
| Billing | Adapter-only (live only with Paystack keys) | `server/payments/{index,paystack,sandbox,types}.ts`, `app/api/billing`, `app/api/webhooks/paystack` | HMAC-verified idempotent webhooks; no keys -> disclosed sandbox ledger, never fake success (`AUDIT-REPORT.md` section 1) |
| Intelligence agents | Implemented, read-only | `server/intelligence.ts` (6 agents), `app/api/intelligence/route.ts` | Agents read/explain/simulate only; cannot sign, move funds, or override validators (`rhestra/README.md` honesty rules) |
| Chain reads | Adapter-only (Koios preprod) with simulated fallback | `server/koios.ts`, `server/chain.ts`, `server/adapter.ts`, `app/api/chain/route.ts` | `mode:"simulated"` labelled; Koios tip validated (slot/block fields) or last-good/simulated fallback (`koios.ts:147-156`) |
| Wallets (user) | Simulated | `WalletDescriptor` in `types.ts`, `server/wallets.ts`, `app/api/wallet/route.ts` | CIP-30-shaped harness with 5 controlled failure modes; NOT real wallet signing (`rhestra/README.md`) |
| On-chain publish | Adapter-only (preprod initial lock) | `app/api/chain/publish/route.ts`, `server/chain/{publish,operator-wallet,commitment-data,commitment-spend-code,genesis}.ts` | 404 when unconfigured; 409 already published; 422 non-Draft/non-ADA; `submit_uncertain` 502 never auto-resubmits (`docs/ONCHAIN-PUBLISH.md`) |

Notes: seed data (`server/seed.ts`) populates pools/commitments/events for the
demo surface; seeded values are not evidence of live activity. On-chain
validators (`on-chain/validators/commitment.ak`) are deployed on preprod and
unaudited — see `docs/MAINNET-READINESS.md`.