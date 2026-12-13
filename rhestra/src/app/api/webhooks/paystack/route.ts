import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPaymentProvider, settleInvoice } from "@/server/payments";
import { getState, pushEvent } from "@/server/store";
import { logger } from "@/server/logger";
import { clientIp, rateLimit } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

const log = logger("webhooks:paystack");

/**
 * Paystack webhook receiver.
 *
 * Signature verification is HMAC-SHA512 over the RAW request body with the
 * secret key, compared (constant-time) to the x-paystack-signature header.
 * The handler is idempotent per charge.reference: retried deliveries of an
 * already-settled invoice return 200 without side effects.
 */

const eventSchema = z.object({
  event: z.string().max(80),
  data: z.object({
    reference: z.string().min(4).max(140),
    status: z.string().max(24).optional(),
    amount: z.number().int().optional(),
  }),
});

export async function POST(req: NextRequest) {
  const rl = rateLimit(`paystack-wh:${clientIp(req)}`, { limit: 60, windowMs: 60_000 });
  if (!rl.ok) {
    return NextResponse.json({ error: "rate_limited", message: "Slow down." }, { status: 429 });
  }

  const provider = getPaymentProvider();
  if (!provider || !provider.supportsWebhook) {
    return NextResponse.json(
      { error: "webhook_unavailable", message: "No live payment provider configured; the sandbox provider has no webhook." },
      { status: 503 }
    );
  }

  const raw = await req.text();
  const verdict = provider.verifyWebhook(raw, req.headers.get("x-paystack-signature"));
  if (!verdict.valid) {
    log.warn("webhook signature rejected", { reason: verdict.reason });
    return NextResponse.json({ error: "invalid_signature", message: verdict.reason }, { status: 401 });
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "bad_payload", message: "Unrecognized event payload." }, { status: 400 });
  }
  const parsed = eventSchema.safeParse(rawJson);
  if (!parsed.success) {
    return NextResponse.json({ error: "bad_payload", message: "Unrecognized event payload." }, { status: 400 });
  }

  const { event, data } = parsed.data;
  if (event === "charge.success") {
    const invoice = getState().invoices.find((i) => i.reference === data.reference);
    if (!invoice) {
      log.warn("webhook for unknown reference", { reference: data.reference });
      // 200 so the provider stops retrying a reference we do not know.
      return NextResponse.json({ ok: true, matched: false });
    }
    const { alreadyPaid } = settleInvoice(data.reference);
    pushEvent({
      at: Date.now(),
      type: "billing.webhook",
      summary: alreadyPaid
        ? `Paystack webhook replay for ${data.reference} (already settled).`
        : `Paystack webhook settled ${data.reference} for ${invoice.orgName}.`,
      severity: "info",
    });
    return NextResponse.json({ ok: true, matched: true, alreadyPaid });
  }

  return NextResponse.json({ ok: true, handled: false, event });
}
