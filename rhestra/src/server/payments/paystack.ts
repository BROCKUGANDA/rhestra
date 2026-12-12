import { createHmac, timingSafeEqual } from "crypto";
import { logger } from "@/server/logger";
import type {
  InitiateResult,
  PaymentInitiation,
  PaymentProvider,
  PaymentMode,
  VerifyResult,
  WebhookVerdict,
} from "./types";

/**
 * Paystack adapter.
 *
 * Implements the real Paystack Transaction API contract:
 *  - POST /transaction/initialize  { email, amount (subunit), currency, reference }
 *    -> data.authorization_url, data.reference
 *  - GET  /transaction/verify/{reference} -> data.status, data.amount
 *  - Webhook signature: HMAC-SHA512 over the raw request body with the secret
 *    key, compared to the x-paystack-signature header (constant-time).
 *
 * Amounts cross this boundary in minor units (kobo/cents) as integers.
 */

const log = logger("payments:paystack");
const BASE = "https://api.paystack.co";

export class PaystackProvider implements PaymentProvider {
  readonly name = "Paystack";
  readonly mode: PaymentMode;
  readonly supportsWebhook = true;

  constructor(private readonly secretKey: string) {
    this.mode = secretKey.startsWith("sk_live_") ? "live" : "test";
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.secretKey}`,
      "Content-Type": "application/json",
    };
  }

  async initiate(payment: PaymentInitiation): Promise<InitiateResult> {
    const res = await fetch(`${BASE}/transaction/initialize`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        email: payment.email,
        amount: payment.amountMinor,
        currency: payment.currency,
        reference: payment.reference,
        callback_url: payment.callbackUrl,
        metadata: {
          planId: payment.planId,
          orgId: payment.orgId,
          product: "rhestra-subscription",
          ...payment.metadata,
        },
      }),
      cache: "no-store",
    });
    const json = (await res.json().catch(() => null)) as
      | { status: boolean; message?: string; data?: { authorization_url: string; reference: string } }
      | null;
    if (!res.ok || !json?.status || !json.data) {
      log.error("initialize failed", { status: res.status, message: json?.message });
      throw new Error(json?.message ?? `Paystack initialize failed (${res.status})`);
    }
    return {
      provider: this.name,
      mode: this.mode,
      reference: json.data.reference,
      authorizationUrl: json.data.authorization_url,
      note: this.mode === "test" ? "Paystack test mode: use a test card at checkout." : undefined,
    };
  }

  async verify(reference: string): Promise<VerifyResult> {
    const res = await fetch(`${BASE}/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: this.headers(),
      cache: "no-store",
    });
    const json = (await res.json().catch(() => null)) as
      | {
          status: boolean;
          data?: { status: string; amount: number; paid_at?: string };
        }
      | null;
    if (!res.ok || !json?.status || !json.data) {
      log.warn("verify failed", { reference, status: res.status });
      return { status: "pending", reference };
    }
    const status: VerifyResult["status"] =
      json.data.status === "success" ? "success" : json.data.status === "abandoned" || json.data.status === "failed" ? "failed" : "pending";
    return {
      status,
      reference,
      amountMinor: json.data.amount,
      paidAt: json.data.paid_at ? Date.parse(json.data.paid_at) : undefined,
    };
  }

  verifyWebhook(rawBody: string, signature: string | null): WebhookVerdict {
    if (!signature) return { valid: false, reason: "Missing x-paystack-signature header." };
    const expected = createHmac("sha512", this.secretKey).update(rawBody).digest("hex");
    const a = Buffer.from(signature.toLowerCase(), "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return { valid: false, reason: "Signature mismatch." };
    }
    return { valid: true };
  }
}
