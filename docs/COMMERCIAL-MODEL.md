# RHESTRA — Commercial Model (pointer summary)

One-page summary, 2026-12-12. This area was already partly covered in
`rhestra/src/server/payments/index.ts` (plan catalog + monetisation comment)
and `rhestra/README.md` (Payments); this doc only collects it. A pitch PDF
exists at `pitch/RHESTRA-pitch.pdf`; it was not text-extracted for this
doc, so nothing here relies on it. No traction, revenue, or user numbers
are claimed anywhere in the sources read.

## Revenue lines (as coded)

1. **Usage-based protocol fees** — "usage-based protocol fees remain the
   core revenue" (`rhestra/src/server/payments/index.ts:12-15`).
   Configured rates live in protocol params
   (`rhestra/src/server/seed.ts`, `ProtocolParams` v3):
   `settlementFeeBps: 25` (0.25% of repayment, enforced in
   `rhestra/src/server/waterfall.ts`) and `originationFeeBps: 40` (0.40%,
   configured in params; enforcement point not verified in this pass —
   treat as configured, not proven collected).
2. **Subscriptions** — plan catalog `PLANS`
   (`rhestra/src/server/payments/index.ts:30-82`):
   Community USD 0/mo (no checkout); Professional USD 49.00/mo
   (`amountMinor 4_900`, checkout enabled); Business USD 299.00/mo
   (`amountMinor 29_900`, checkout enabled); Institutional negotiated
   pricing (no checkout). Subscriptions "fund treasury workspaces, risk
   intelligence and developer tooling".

## Pricing status — unvalidated

The code states it plainly: "Prices are proposals, not validated
willingness to pay" (`payments/index.ts`). Fee-bps values are governance
parameters with recorded history (e.g. settlement fee 30 -> 25 bps in
seed param history PC-118), i.e. they are settable policy, not market
evidence. There is no documented willingness-to-pay study, conversion data,
or signed customer in the sources read for this doc.

## Collection mechanics today

Paystack adapter when `PAYSTACK_SECRET_KEY` is configured (initialize /
verify / HMAC-SHA512 webhooks, idempotent — `payments/paystack.ts`);
otherwise a disclosed sandbox ledger (`payments/sandbox.ts`). Until keys
are configured and an end-to-end paid checkout is verified, subscription
figures above are list-price proposals, not revenue.
