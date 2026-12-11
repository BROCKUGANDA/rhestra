import { randomBytes } from "crypto";
import { getState } from "@/server/store";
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
 * Sandbox payment provider.
 *
 * Active when no Paystack keys are configured. It mirrors the provider
 * interface exactly - initiate, verify, webhook - but completes payments
 * locally against the invoice ledger, so the full billing flow is
 * demonstrable (and testable) without live keys or outbound HTTP. The UI
 * always discloses that the sandbox provider is active.
 */

const log = logger("payments:sandbox");

const statuses = new Map<string, { status: "pending" | "success" | "failed"; amountMinor: number }>();

export class SandboxPaymentProvider implements PaymentProvider {
  readonly name = "Sandbox ledger";
  readonly mode: PaymentMode = "sandbox";
  readonly supportsWebhook = false;

  async initiate(payment: PaymentInitiation): Promise<InitiateResult> {
    const reference = `rhestra-sbx-${randomBytes(9).toString("hex")}`;
    statuses.set(reference, { status: "pending", amountMinor: payment.amountMinor });
    log.info("sandbox checkout initiated", { reference, planId: payment.planId });
    return {
      provider: this.name,
      mode: this.mode,
      reference,
      sandbox: true,
      note: "Sandbox provider active: no Paystack keys configured. Complete the payment locally to activate the plan.",
    };
  }

  /** Marks a sandbox payment as settled (used by the local completion flow). */
  settle(reference: string): boolean {
    const rec = statuses.get(reference);
    if (!rec) return false;
    rec.status = "success";
    return true;
  }

  async verify(reference: string): Promise<VerifyResult> {
    const local = statuses.get(reference);
    if (local) {
      return {
        status: local.status,
        reference,
        amountMinor: local.amountMinor,
        paidAt: local.status === "success" ? Date.now() : undefined,
      };
    }
    // Fall back to the invoice ledger (e.g. after a process restart).
    const invoice = getState().invoices.find((i) => i.reference === reference);
    return {
      status: invoice?.status === "paid" ? "success" : invoice ? "pending" : "failed",
      reference,
      amountMinor: invoice?.amountMinor,
      paidAt: invoice?.paidAt,
    };
  }

  verifyWebhook(_rawBody: string, _signature: string | null): WebhookVerdict {
    return { valid: false, reason: "The sandbox provider has no webhook endpoint." };
  }
}
