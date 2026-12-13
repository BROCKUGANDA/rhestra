# RHESTRA — Commitment-Native Finance

**A programmable liquidity coordination protocol for Cardano.**

RHESTRA turns time-bound financial obligations into reusable, composable on-chain
liquidity: organizations publish commitments, providers fund them under explicit
terms, and a deterministic settlement waterfall distributes every repayment with
exact asset conservation. This repository is the complete product surface built
for the Cardano hackathon window — 13 product modules, a full protocol engine,
and the honest risk disclosures the domain demands.

## Run

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # production build
```

The protocol state persists to `.data/rhestra-state.json` (seeded on first boot).
Delete the directory to reset to the pristine seed.

## Product modules

| Module | Route | What it does |
| --- | --- | --- |
| Overview | `/` | Protocol hero, live stats, 3D graph preview, event feed |
| Rhestra Exchange | `/exchange` | Discover, filter, inspect and fund commitments (Journey B) |
| Commitment Studio | `/studio` | 9-step creation sequence with evidence hashing and settlement simulation (Journey A) |
| Liquidity Engine | `/liquidity` | Pools, deposits/withdrawals, reservations, policies |
| Capital Desk | `/capital` | Provider portfolios, exposure, realized returns |
| Settlement Network | `/settlement` | Waterfall runner, failure paths, settlement log (Journeys C & D) |
| Risk Observatory | `/risk` | Concentration, maturity ladder, collateral coverage, stress scenarios |
| Evidence Registry | `/evidence` | SHA-256 publication, attestation ledger, verification tool |
| Commitment Graph | `/graph` | 3D commitment graph (React Three Fiber) + 2D dependency view |
| Treasury Console | `/treasury` | Organizational capital, obligations calendar, cash-flow forecast |
| Rhestra Intelligence | `/intelligence` | Six read-only analyst agents + scenario console |
| Developer Gateway | `/developers` | API reference, SDK adapter seam, signed webhooks, validator blueprint |
| Governance Centre | `/governance` | Parameters, change history, permissions matrix |

## Protocol core

- **State machine** — exactly ten states: `draft → published → partially_funded
  → funded → settling → settled` plus the failure path
  `expired → disputed → recovery → refunded`. Every transition names an
  authorized actor and a redeemer with explicit guards
  (`src/lib/protocol/types.ts`, enforced in `src/server/engine.ts`).
- **Deterministic waterfall** — priority order: settlement fee → penalty fee →
  provider principal (FIFO/pro-rata) → provider yield → collateral release →
  originator remainder. The sum of all lines equals the total inputs
  (repayment + collateral) by construction (`src/server/waterfall.ts`).
- **Replay protection** — a version nonce is consumed by every state change;
  the settlement nonce guarantees single execution.
- **Chain simulator** — preprod-shaped slots, blocks, epochs, fees and tx
  hashes (`src/server/chain.ts`), behind a typed `SettlementProvider` adapter
  seam (`src/server/adapter.ts`) so Blockfrost/Koios/Yaci adapters can replace
  the simulator without touching product code.
- **Wallets** — CIP-30-shaped discovery, connect and sign simulation with five
  controlled failure modes (unavailable, rejected, wrong network, timeout,
  insufficient ADA).

## Honesty rules (non-negotiable in the product)

- A blockchain cannot verify off-chain invoices or deliveries. Evidence hashes
  prove publication, not truth; oracle and counterparty risk is disclosed on
  every surface that touches it.
- AI agents are read-only by default: they read, explain, simulate and prepare.
  They cannot sign, move funds, invent attestations or override validators.
- Nothing here is audited. ContractsLibrary releases are previews until
  audited; the RHESTRA validators are protocol-specific components specified in
  the Developer Gateway blueprint. Never describe this build as audited.
- Glacier Pulse never implies guaranteed yield; Ember Signal never decorates.

## Design system

Obsidian chromatic architecture (10 named tokens), six signature gradients,
Sora / Inter / IBM Plex Mono / Instrument Serif, custom protocol glyphs on a
24px grid at 1.75px stroke, hand-built SVG instrumentation (no chart library),
three motion speeds (micro 150ms, standard 260ms, expressive 620ms), reduced
motion support, optional sound cues (muted by default) and opt-in haptics.

## Production hardening

- **SSR + SEO/AEO/GEO** - every route is a server component with per-route
  metadata and canonicals; SSR HTML contains the live protocol content.
  OpenGraph/Twitter cards with a branded OG image, geo metadata (Nairobi base),
  Organization/WebSite JSON-LD, FAQ page with FAQPage JSON-LD, robots.txt,
  sitemap.xml, installable web manifest with app shortcuts.
- **Sessions & RBAC** - signed HttpOnly session cookie (HMAC-SHA256, 8h, SameSite=Lax,
  Secure in production). Five roles (visitor, member, oracle, arbitrator,
  governance) with a single shared capability map enforced in the API layer and
  mirrored in the UI (identity switcher in the top bar). Publishing is scoped
  to the member's organization workspace.
- **Middleware** - per-request CSP (nonce + strict-dynamic in production,
  HMR-compatible in dev), HSTS, frame/clickjacking protection, Permissions
  Policy, Cross-Origin-Opener-Policy, same-origin enforcement on mutations,
  and per-IP sliding-window rate limiting (429 + Retry-After).
- **Race & failure discipline** - async mutex serializes all protocol
  mutations; `x-idempotency-key` makes funding/settlement retries exactly-once;
  zod validates every mutating payload; SSE reconnect uses jittered exponential
  backoff; client fetches dedupe through an AbortController.
- **Payments** - `PaymentProvider` seam with a full Paystack adapter
  (initialize, verify, HMAC-SHA512-verified idempotent webhooks). Without
  keys, billing is unavailable (503) unless the local sandbox ledger is
  explicitly enabled (`RHESTRA_PAYMENTS_SANDBOX=enabled`, never silently).
  Billing module: plans, checkout, invoices, subscriptions, cancellation.
- **Operations** - /api/health probe, /api/openapi (OpenAPI 3.1 contract for
  SDK generation), route-level error boundaries, styled 404, loading states,
  structured JSON logging, central env config (SESSION_SECRET,
  PAYSTACK_SECRET_KEY, NEXT_PUBLIC_SITE_URL).
- **Cross-browser & mobile** - backdrop-filter fallbacks, -webkit prefixes,
  explicit Safari/Firefox range styling, tap-highlight suppression,
  text-size-adjust, browserslist targets, safe-area insets, drawer navigation
  on small screens, touch-sized controls.

## API

Same-origin only. Snapshot: `GET /api/protocol`. Lifecycle dispatch:
`POST /api/commitments/{id}/actions` (RBAC + idempotency). Waterfall preview:
`POST /api/waterfall`. Live feed: `GET /api/stream` (SSE). Sessions:
`/api/session`. Billing: `/api/billing`, webhook: `/api/webhooks/paystack`.
Health: `/api/health`. Contract: `/api/openapi`. Full reference in the
Developer Gateway.

## Environment

| Variable | Purpose | Default |
| --- | --- | --- |
| `SESSION_SECRET` | HMAC key for session cookies | ephemeral dev value (warned) |
| `PAYSTACK_SECRET_KEY` | `sk_live_...`/`sk_test_...`; absent => billing 503 (sandbox only if explicitly enabled) | unset |
| `NEXT_PUBLIC_SITE_URL` | canonical origin for SEO artifacts | `http://localhost:3000` |
| `RHESTRA_CONTACT_EMAIL` | legal contact in JSON-LD and documents | `legal@rhestra.example` |
