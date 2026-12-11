# RHESTRA — Frontend / API-Surface Audit Fixes

Date: 2026-12-11 · Scope: `rhestra/src/app/**`, `rhestra/src/components/**`,
`rhestra/src/lib/client/**`, new pure helpers in `rhestra/src/lib/client/export.ts`.
`src/server/**` and `on-chain/**` were read-only for this pass (parallel backend
audit). No commits made; no secrets recorded anywhere in this report.

Baseline before this pass: `npx vitest run` = 20 passed; `npm run build` = pass.

## 1. Findings fixed

| # | Sev | File(s) | Finding | Fix |
|---|-----|---------|---------|-----|
| 1 | High | `src/app/api/billing/route.ts` GET | Unauthenticated callers received the last 20 invoices of **all** organizations (`s.invoices.slice(-20)` when no session org). Cross-org invoice enumeration. | No-org sessions now get `invoices: []` (plans/provider still public). Verified live: unauthenticated GET returns `invoices: []`. |
| 2 | High | `src/app/api/billing/route.ts` POST `sandbox_pay` | Any `billing_checkout` user could settle **another org's** invoice by reference (no org check on the invoice). | Invoice must belong to the caller's org; foreign references get the same undifferentiated 404 as unknown ones (no existence leak). |
| 3 | High | `billing`, `pools`, `governance`, `commitments/[id]/actions`, `commitments` POST | Idempotent replay was served **before** authorization: a cached success (keyed only by header key + body) could be replayed by a different/unauthenticated caller. | Replay checks moved after `requireCapability` (and after org-scope for commitment actions). Actions digest now also binds the commitment id (`{commitmentId, body}`), so identical bodies to different commitments no longer collide. Cross-route/caller binding inside the shared `idempotencyKeyOf` helper itself is the backend worker's `src/server/idempotency.ts` (see §4). |
| 4 | Medium | `src/app/api/waterfall/route.ts` | No validation: `await req.json()` threw 500 on malformed JSON; `String(undefined)` → `"undefined"` commitment id; `Math.round(NaN)`; unbounded `penaltyBps`; error response leaked the engine exception message. | Zod schema: `commitmentId` regex, `input` int 0..1e15, `penaltyBps` int 0..50000. Malformed JSON → 400 `invalid_body`. Engine errors → generic `preview_failed` message. |
| 5 | Medium | `src/app/api/wallet/route.ts` | `simulate` cast unchecked; `walletId`/`purpose` via `String(...)` (→ `"undefined"`); `amountLovelace` could be NaN/negative/huge; malformed JSON → 500. | Zod discriminated union (`connect`/`sign`), shared `simulate` enum, bounded `amountLovelace` (int 0..1e15) and string lengths; GET validates `?simulate=` (400 on unknown mode). |
| 6 | Medium | `src/app/api/evidence/route.ts` POST | `await req.json()` uncaught (500 on malformed JSON, TypeError on `null.sha256`); any type coerced via `String(...)`. | Zod `{sha256: string ≤256}`; malformed/wrong-type → 400 `invalid_body`. Valid-string-but-not-hex still returns the existing `{verified:false}` 200 contract. |
| 7 | Medium | `src/app/api/intelligence/route.ts` | Uncaught JSON parse; `Number("half")` → NaN fraction; unbounded `maturityShiftDays`; `commitmentId` unchecked; GET `orgId` unvalidated. | Zod scenario schema (fraction 0..120, shift ±3650, id regex); GET rejects malformed `orgId` with 400. |
| 8 | Medium | `src/app/api/webhooks/route.ts` POST | Uncaught JSON parse; `eventId` coerced via `String(...)` (objects → `"[object Object]"` lookups); signing secret hard-coded in source. | Zod `{eventId?: string 1..64}` (empty body still allowed for the demo fire-test). Secret now `process.env.RHESTRA_WEBHOOK_SECRET` with the existing demo fallback for local dev only. |
| 9 | Medium | `src/app/api/webhooks/paystack/route.ts` | `JSON.parse(raw)` threw on a correctly-signed-but-malformed body → 500 instead of 400. | Parse guarded; failure → 400 `bad_payload`. |
|10 | Medium | `src/app/api/governance/route.ts` | Any int 0..1e11 accepted for every param, e.g. `settlementFeeBps: 100000000000` (fee ≫ 100% of input). | Per-param bounds via `superRefine`: fee bps 0..10000, `minCollateralRatioBps` 0..50000, `maxFundingWindowDays` 1..3650, `disputeBondLovelace` 0..1e11. Live-verified: 999999 bps → 400 with bound message; 30 bps → 200. |
|11 | Medium | `src/app/api/commitments/[id]/actions/route.ts` | `fund` without `amount` and `publish_evidence` without `sha256` passed validation into `body.amount!` / `body.sha256!` non-null assertions. | Per-action required-field checks → 400 `invalid_body` before the lock. (Org-scope 403 still takes precedence for foreign commitments, as before.) |
|12 | Medium | `src/app/api/commitments/route.ts` POST | Idempotency digest computed over `null` body (`idempotencyKeyOf(req, null)`) — distinct creates sharing a key collided and replayed the first response. `maturityAt`/`fundingWindow` unbounded (negative/±years). Body parsed twice. | Body read once; digest over the actual raw body; replay after authz + validation. Timestamps bounded 0..2100-01-01. |
|13 | Medium | `src/app/api/commitments/[id]/route.ts`, `chain/route.ts`, `pools/route.ts` | Non-`ProtocolError` exceptions rethrown → framework 500 HTML page (inconsistent API errors). Malformed detail id reached the engine. | Id regex → 400 `bad_id` (detail route); all three now return JSON `{error:"internal", message:…}` 500s. |
|14 | Medium | `src/app/api/stream/route.ts` (SSE) | No disconnect handling: the 2 s ticker kept running and enqueueing into dead streams until the 30-min lifetime; per-connection interval leak under tab churn. Initial `send` was outside any guard. | `ReadableStream.cancel()` + `req.signal` abort listener both run one idempotent `cleanup()` (clears interval + lifetime timer, flips a `closed` guard in `send`). Live-verified: abort mid-stream, health still 200. |
|15 | Low | `src/app/api/billing/route.ts` POST catch | Non-auth error messages (provider/engine internals) returned verbatim to clients. | Auth messages (403) unchanged; all other failures → generic `"Billing request failed."` 422. |
|16 | Medium | `src/lib/client/store.tsx` — `discoverWallets` | No try/catch and no `res.ok` check: network/JSON failures became unhandled promise rejections at `void discoverWallets(...)` call sites; wallet state never updated. | Wrapped: on failure clears wallets, sets `walletState: "unavailable"`, toasts once, returns `[]`. Non-array payloads coerced to `[]`. |
|17 | Medium | `src/lib/client/store.tsx` — `connectWallet` | (a) Network failure silently set `unavailable` with no user feedback. (b) Session issuance ran **inside a `setSession` updater** via a fire-and-forget async IIFE: StrictMode double-invokes updaters (double session POST) and rejections were unhandled. | (a) Error toast + warning tone in the catch. (b) Replaced with a `sessionRef` mirror read after success; the follow-up POST is awaited in try/catch; wallet stays connected if identity issuance fails. |
|18 | Low | `src/lib/client/store.tsx` — `setIdentity` / `signOutSession` | `setIdentity` network failure returned `false` silently; `signOutSession` propagated fetch rejection to `void` callers despite the `finally`. | Toast on identity network failure; sign-out swallow-and-reset in catch (state resets in `finally` as before). |
|19 | Medium | `src/components/CommitmentDetail.tsx` — `load()` | Fetch/`res.json()` rejection unhandled (`try/finally` only); error bodies (`{error,message}`) were stored as if they were a detail payload; switching commitments kept showing the **previous** commitment while the next loaded. ErrorState had no specific message. | `catch` sets a load-error message; `!res.ok`/missing `commitment` clears detail and surfaces the API message; effect resets detail+error on id change; retry preserved. URL id `encodeURIComponent`-escaped. |
|20 | Medium | `CommitmentDetail.tsx` — `act()` / `fund()`; `components/ModuleFrame.tsx` — `callCommitmentAction` | `setBusy(action)` cleared only on the happy path — any throw (network, bad JSON) left the button spinning forever and produced unhandled rejections. `signData.message` could be `undefined` (blank toast). | `try/finally` around both flows; helper now catches fetch/JSON failures and always resolves `{ok:false, message}`; fallback messages everywhere; id escaped in the helper URL. |
|21 | Low | `src/app/layout.tsx`, `src/app/(site)/faq/page.tsx` | JSON-LD via `dangerouslySetInnerHTML` with raw `JSON.stringify` — safe today (static data) but one future interpolated string containing `</script>` would break out. Only two `dangerouslySetInnerHTML` sinks exist in the app; both are these JSON-LD blocks. | `<` escaped to `\\u003c` in the serialized JSON at both sinks. No other XSS sinks found (`grep` over `src/**`); all other rendering is React-escaped text. |
|22 | Low | A11y quick wins on touched surfaces | Waterfall tab buttons lacked `type`/`aria-pressed`; treasury org `<Select>` had no label; new export buttons needed accessible names. | `type="button"` + `aria-pressed` on waterfall tabs; labelled (`htmlFor` + `sr-only`) treasury select; export buttons carry descriptive `title`s. (`Button` has no `aria-label` prop — title used instead of extending the primitive here.) |
|23 | Info | Dead controls / links sweep | `grep` for `href="#"`, no-op `onClick`, `javascript:` across `src/**`: **none found**. The only fragment link (`#primitives` on the landing page) targets a real `id="primitives"` section. All `onClick={() => void …}` handlers are real async actions (now rejection-safe per #16–20 on the touched paths). | No change needed; noted so the sweep is on record. |

Routes reviewed and intentionally unchanged: `auth/signin`, `auth/signup`
(zod + rate-limited already), `session` (see §4 demo-identity note),
`health`, `openapi`, `protocol` (public visitor read model by design),
`commitments` GET filters (exact-match filters on public data).

## 2. New features

Both are client-side exports built from data the app already fetched; no new
server logic. Pure builders live in `src/lib/client/export.ts` (unit-tested),
with a guarded DOM download helper (`downloadTextFile`, no-op outside a
browser).

### 2a. Treasury CSV export — `src/app/(console)/(modules)/treasury/TreasuryView.tsx`

- "Export CSV" button beside the organization selector in the Treasury header.
- Downloads `rhestra-treasury-<orgId>-<YYYY-MM-DD>.csv` containing, for the
  selected organization: one `record_type=commitment` row per commitment
  (target/funded/returned, collateral, maturity, status, asset — **base
  units exactly as the API reports them**, no display rounding) and one
  `record_type=reservation` row per reservation linked to those commitments
  (provider, pool, amount, yield bps, repaid/yielded, settle/lock dates).
  Reservations of other organizations' commitments are excluded.
- CSV safety: RFC-4180 quoting (commas/quotes/newlines) **and** spreadsheet
  formula-injection neutralisation (string cells starting with `= + - @`
  get a leading `'`). Numbers are never apostrophe-escaped.
- Empty state: button is disabled with an explanatory `title` when the org
  has no commitments; the handler also toasts a friendly message instead of
  producing a header-only file in that case. Success/blocked-download toasts
  both handled.

### 2b. Commitment evidence bundle export — `src/components/CommitmentDetail.tsx`

- "Export evidence bundle" button in the Evidence & attestations panel of
  the commitment drawer.
- Downloads `rhestra-evidence-<commitmentId>-<YYYY-MM-DD>.json`:
  `{schema:"rhestra.evidence-bundle/v1", exportedAt, commitment, reservations,
  evidence, attestations, waterfallProjection:{atFullTarget, atPartial},
  graphNeighbors}` — taken verbatim from the existing
  `GET /api/commitments/{id}` response (the waterfall projections are the
  server-computed previews already in that payload; no new endpoint needed).
- Empty state: a draft with no evidence/attestations/reservations still
  exports a valid bundle with empty arrays (commitment + projections are the
  evidence of record at that point). The button only renders inside the
  loaded-detail view, so it can never download a broken/partial file;
  blocked downloads surface an error toast.

### Tests added

`rhestra/tests/export.test.ts` (9 tests): CSV escaping (comma/quote/newline
doubling), formula-injection neutralisation (string vs numeric cells),
treasury CSV shape (header, commitment+reservation rows, base-unit amounts,
ISO dates), cross-org reservation exclusion, header-only empty export +
`hasTreasuryRows`, dated file names, evidence-bundle contents
(commitment/reservations/evidence/attestations/both waterfall projections,
JSON-serialisable), and the empty-evidence bundle.

## 3. Verification performed

- `npx vitest run tests/export.test.ts tests/protocol.test.ts tests/koios-adapter.test.ts`
  → **29 passed** (20 pre-existing + 9 new). The full `npm test` also includes
  the backend worker's in-progress `tests/audit.test.ts` (21 server-side red
  tests for their phase; its two route-level cases that touch this surface —
  governance bps bounds and billing cross-org `sandbox_pay` — pass in
  isolation) and their temporary `debug-route.test.ts`. Not run/modified here.
- `npm run build` → **pass** (Next.js type-checks the app; treasury 4.12 kB).
- Live smoke (isolated instance: fresh temp data dir via
  `RHESTRA_DATA_DIR`, strong ephemeral `SESSION_SECRET`, port 3000; killed
  afterwards and the temp dir deleted — the shared `rhestra/.data` was not
  touched, mtime unchanged):
  - Malformed JSON / wrong types / `null` bodies → 400 JSON on
    evidence, wallet (GET+POST), waterfall, intelligence, webhooks.
  - Negative/huge waterfall inputs → 400; valid preview → 200.
  - Unauthenticated billing GET → `invoices: []`.
  - Governance `settlementFeeBps: 999999` → 400 bound message; `30` → 200.
  - Member `fund` without amount → 400; visitor `fund` → 403;
    malformed commitment id → 400.
  - `/`, `/treasury`, `/console`, `/faq` → 200; SSE first frame received,
    client abort, health still 200.
- `verify_production` / `verify_protocol` were **not** run (backend worker
  owns server state this phase, per assignment).

## 4. Remaining risks / not fixed here

1. **Demo identity minting (by design, High if shipped as-is).**
   `POST /api/session` issues a signed session for any requested role
   (including `governance`) without credentials — the UI identity switcher
   and the verify scripts depend on it. Acceptable for the demo harness;
   must be replaced by real authn before any production deployment.
2. **Unauthenticated demo webhook fire-test (Low–Medium).** `POST /api/webhooks`
   mutates the event log (`webhook.test_fired`) with no session — kept because
   the protocol verify script exercises it unauthenticated; the signing secret
   is now env-overridable. Gate it behind a capability before production.
3. **Idempotency digest binding lives in `src/server/idempotency.ts`.**
   Routes now check replay after authz and the actions route binds the
   commitment id, but binding the digest to endpoint path + caller session
   inside the shared helper is the backend worker's server-side fix (their
   `audit.test.ts` cases for it are currently red against the server helper).
4. **Public read model.** `GET /api/protocol`, commitments, evidence registry
   and detail are visitor-readable by design (RBAC "visitor: read-only access
   to every market and registry"). Anything sensitive must not be added to
   these payloads.
5. **Other views' fetch error handling.** Several module views use
   `try/finally` without `catch` around fetches (busy state clears, but a
   network failure is silent console rejection). The store and the
   commitment-action path — the shared infrastructure — are fixed; sweeping
   every view was out of this pass's diff budget.
6. **Rate limiting** remains per-route/middleware in-memory (IP windows);
   the new zod validation runs after the middleware limiter for mutations,
   so malformed-body floods still consume limiter budget but cannot reach
   the engine. Redis-backed limiting is the documented roadmap item.
7. Pre-existing, untouched: preprod chain mode advertised by the live
   snapshot, visa-free simulated wallet layer, JSON-file store — all
   documented in `AUDIT-REPORT.md` §3/§7.
