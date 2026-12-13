import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { randomUUID } from "crypto";
import { getState, persist, pushEvent } from "@/server/store";
import { getPaymentProvider, paymentProviderInfo, PLANS, settleInvoice } from "@/server/payments";
import { requireCapability } from "@/server/authz";
import { getEntitlements } from "@/server/entitlements";
import { readSessionFromRequest } from "@/server/session";
import { withProtocolLock } from "@/server/lock";
import { idempotencyKeyOf, findIdempotent, rememberIdempotent } from "@/server/idempotency";

export const dynamic = "force-dynamic";

/** Plans, provider info, current org subscription and invoice history. */
export async function GET(req: NextRequest) {
  const session = readSessionFromRequest(req);
  const s = getState();
  const orgId = session?.orgId;
  return NextResponse.json({
    plans: PLANS,
    provider: paymentProviderInfo(),
    subscription: orgId ? s.subscriptions.find((x) => x.orgId === orgId) ?? null : null,
    entitlements: orgId ? getEntitlements(orgId) : null,
    invoices: orgId ? s.invoices.filter((i) => i.orgId === orgId).sort((a, b) => b.createdAt - a.createdAt) : [],
  });
}

const checkoutSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("checkout"),
    planId: z.enum(["professional", "business"]),
    email: z.string().email().max(120),
  }),
  z.object({
    action: z.literal("sandbox_pay"),
    reference: z.string().regex(/^rhestra-(sbx|pay)-[a-z0-9-]+$/),
  }),
  z.object({
    action: z.literal("cancel"),
  }),
  z.object({
    action: z.literal("verify"),
    reference: z.string().min(4).max(140),
  }),
]);

export async function POST(req: NextRequest) {
  const rawBody = await req.json().catch(() => null);
  const digest = idempotencyKeyOf(req, rawBody);
  const parsed = checkoutSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") },
      { status: 400 }
    );
  }
  const body = parsed.data;

  try {
    const session = readSessionFromRequest(req);
    requireCapability(session, "billing_checkout");
    // Replay is checked only after authorization: a cached success must
    // never be served to a different (or unauthenticated) caller.
    const cached = findIdempotent(digest);
    if (cached) {
      return new NextResponse(cached.body, {
        status: cached.status,
        headers: { "Content-Type": "application/json", "Idempotent-Replay": "true" },
      });
    }
    const orgId = session!.orgId ?? "org_kilifi";

    const result = await withProtocolLock(async () => {
      const s = getState();
      const org = s.organizations.find((o) => o.id === orgId);

      if (body.action === "cancel") {
        const sub = s.subscriptions.find((x) => x.orgId === orgId);
        if (sub) {
          sub.status = "canceled";
          pushEvent({
            at: Date.now(),
            type: "billing.canceled",
            summary: `Subscription canceled for ${org?.name ?? orgId}.`,
            severity: "attention",
          });
          persist();
        }
        return NextResponse.json({ ok: true, subscription: sub ?? null });
      }

      if (body.action === "sandbox_pay") {
        const provider = getPaymentProvider();
        if (!provider || provider.mode !== "sandbox") {
          return NextResponse.json(
            { error: "not_sandbox", message: "Live payment keys are configured; complete checkout at the provider." },
            { status: 400 }
          );
        }
        const invoice = s.invoices.find((i) => i.reference === body.reference);
        if (!invoice || invoice.orgId !== orgId) {
          // Same 404 for foreign references: do not confirm other orgs' invoices exist.
          return NextResponse.json({ error: "not_found", message: "Invoice not found." }, { status: 404 });
        }
        // Sandbox ledger settles, then the invoice ledger mirrors it.
        const sandbox = provider as unknown as { settle?: (r: string) => boolean };
        sandbox.settle?.(body.reference);
        const { alreadyPaid } = settleInvoice(body.reference);
        const updated = s.invoices.find((i) => i.reference === body.reference)!;
        return NextResponse.json({ ok: true, alreadyPaid, invoice: updated });
      }

      if (body.action === "verify") {
        const existing = s.invoices.find((i) => i.reference === body.reference);
        if (!existing || existing.orgId !== orgId) {
          // Same 404 for foreign references (no invoice enumeration).
          return NextResponse.json({ error: "not_found", message: "Invoice not found." }, { status: 404 });
        }
        const provider = getPaymentProvider();
        if (!provider) {
          return NextResponse.json(
            { error: "payments_not_configured", message: "No payment provider is configured on this server (set PAYSTACK_SECRET_KEY)." },
            { status: 503 }
          );
        }
        const v = await provider.verify(body.reference);
        if (v.status !== "success") {
          return NextResponse.json({ ok: true, settled: false, status: v.status, invoice: existing });
        }
        if (v.amountMinor !== undefined && v.amountMinor !== existing.amountMinor) {
          return NextResponse.json(
            { error: "amount_mismatch", message: "Paid amount does not match this invoice; do not retry — contact support with your reference." },
            { status: 422 }
          );
        }
        const { alreadyPaid } = settleInvoice(body.reference);
        const updated = s.invoices.find((i) => i.reference === body.reference)!;
        return NextResponse.json({ ok: true, alreadyPaid, settled: true, invoice: updated });
      }

      // --- checkout -------------------------------------------------------
      const plan = PLANS.find((p) => p.id === body.planId)!;
      const provider = getPaymentProvider();
      if (!provider) {
        return NextResponse.json(
          { error: "payments_not_configured", message: "No payment provider is configured on this server (set PAYSTACK_SECRET_KEY)." },
          { status: 503 }
        );
      }
      const reference = `rhestra-pay-${randomUUID().slice(0, 12)}`;
      const invoice = {
        id: `INV-${randomUUID().slice(0, 8).toUpperCase()}`,
        reference,
        orgId,
        orgName: org?.name ?? orgId,
        planId: plan.id,
        amountMinor: plan.amountMinor,
        currency: plan.currency,
        status: "pending" as const,
        provider: provider.name,
        providerMode: provider.mode,
        createdAt: Date.now(),
        authorizationUrl: undefined as string | undefined,
      };
      s.invoices.push(invoice);
      const initiation = await provider.initiate({
        reference,
        amountMinor: plan.amountMinor,
        currency: plan.currency,
        email: body.email,
        planId: plan.id,
        orgId,
        callbackUrl: `${req.nextUrl.origin}/console/billing`,
      });
      if (initiation.authorizationUrl) invoice.authorizationUrl = initiation.authorizationUrl;
      persist();
      pushEvent({
        at: Date.now(),
        type: "billing.checkout",
        summary: `Checkout initiated for ${org?.name ?? orgId} (${plan.name}) via ${provider.name} [${provider.mode}].`,
        severity: "info",
      });
      return NextResponse.json({ ok: true, invoice, initiation });
    });

    rememberIdempotent(digest, result.status, JSON.stringify(await result.clone().json()));
    return result;
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Billing request failed.";
    const isAuth = msg.includes("authorized") || msg.includes("Sign in");
    const status = isAuth ? 403 : 422;
    const message = isAuth ? msg : "Billing request failed.";
    const res = NextResponse.json({ error: "billing_failed", message }, { status });
    rememberIdempotent(digest, status, JSON.stringify({ error: "billing_failed", message }));
    return res;
  }
}
