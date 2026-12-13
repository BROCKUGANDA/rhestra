import { randomUUID } from "crypto";
import { config } from "@/server/config";
import { getState, persist, pushEvent } from "@/server/store";
import { logger } from "@/server/logger";
import type { PaymentProvider } from "./types";
import { PaystackProvider } from "./paystack";
import { SandboxPaymentProvider } from "./sandbox";
import { invoicePaidEmail } from "@/server/email";

/**
 * Provider selection and plan catalog.
 *
 * Plans mirror the monetization architecture: usage-based protocol fees
 * remain the core revenue; subscriptions fund treasury workspaces, risk
 * intelligence and developer tooling. Prices are proposals, not validated
 * willingness to pay.
 */

const log = logger("payments");

export interface BillingPlan {
  id: "community" | "professional" | "business" | "institutional";
  name: string;
  amountMinor: number;
  currency: string;
  interval: "monthly";
  checkout: boolean;
  /** Included seats (org members); null = unlimited. Enforced via entitlements.ts. */
  seats: number | null;
  /** On-chain publish actions per calendar month; null = unlimited. 0 = read-only plan. */
  monthlyPublishes: number | null;
  /** Developer Gateway API access (professional+ per feature list). */
  developerApi: boolean;
  features: string[];
}

export const PLANS: BillingPlan[] = [
  {
    id: "community",
    name: "Community",
    amountMinor: 0,
    currency: "USD",
    interval: "monthly",
    checkout: false,
    seats: 1,
    monthlyPublishes: 0,
    developerApi: false,
    features: [
      "Public markets and basic analytics",
      "Read-only registries and graphs",
      "Community support channels",
    ],
  },
  {
    id: "professional",
    name: "Professional",
    amountMinor: 4_900,
    currency: "USD",
    interval: "monthly",
    checkout: true,
    seats: 5,
    monthlyPublishes: 50,
    developerApi: true,
    features: [
      "Advanced portfolio and commitment tools",
      "Full Risk Observatory instrumentation",
      "Scenario simulations and evidence verification",
      "Developer Gateway API access",
    ],
  },
  {
    id: "business",
    name: "Business",
    amountMinor: 29_900,
    currency: "USD",
    interval: "monthly",
    checkout: true,
    seats: 25,
    monthlyPublishes: 500,
    developerApi: true,
    features: [
      "Treasury workflows for one organization",
      "Organizational reporting and settlement calendar",
      "Priority settlement orchestration",
      "Webhook integrations with signed deliveries",
    ],
  },
  {
    id: "institutional",
    name: "Institutional",
    amountMinor: 0,
    currency: "USD",
    interval: "monthly",
    checkout: false,
    seats: null,
    monthlyPublishes: null,
    developerApi: true,
    features: [
      "Dedicated liquidity infrastructure",
      "Custom integrations and SLAs",
      "Negotiated pricing - contact the protocol team",
    ],
  },
];

/**
 * The active payment provider, or null when neither Paystack keys nor the
 * explicitly-enabled sandbox are configured. Callers must treat null as
 * "billing unavailable" (503) - never settle an invoice without a provider.
 */
export function getPaymentProvider(): PaymentProvider | null {
  if (config.paystackSecret) {
    return new PaystackProvider(config.paystackSecret);
  }
  if (config.paymentsSandboxEnabled) {
    return new SandboxPaymentProvider();
  }
  return null;
}

export function paymentProviderInfo() {
  const provider = getPaymentProvider();
  if (!provider) {
    return {
      name: "Not configured",
      mode: "unconfigured" as const,
      supportsWebhook: false,
      liveKeysConfigured: false,
    };
  }
  return {
    name: provider.name,
    mode: provider.mode,
    supportsWebhook: provider.supportsWebhook,
    liveKeysConfigured: Boolean(config.paystackSecret),
  };
}

/** Marks an invoice paid and activates the org's subscription. Idempotent. */
export function settleInvoice(reference: string, paidAt = Date.now()): { settled: boolean; alreadyPaid: boolean } {
  const s = getState();
  const invoice = s.invoices.find((i) => i.reference === reference);
  if (!invoice) return { settled: false, alreadyPaid: false };
  if (invoice.status === "paid") return { settled: true, alreadyPaid: true };
  invoice.status = "paid";
  invoice.paidAt = paidAt;

  const existing = s.subscriptions.find((x) => x.orgId === invoice.orgId);
  const renewsAt = paidAt + 30 * 86_400_000;
  if (existing) {
    existing.planId = invoice.planId;
    existing.status = "active";
    existing.renewsAt = renewsAt;
  } else {
    s.subscriptions.push({
      id: `SUB-${randomUUID().slice(0, 8).toUpperCase()}`,
      orgId: invoice.orgId,
      planId: invoice.planId,
      status: "active",
      startedAt: paidAt,
      renewsAt,
    });
  }
  pushEvent({
    at: Date.now(),
    type: "billing.paid",
    summary: `Subscription payment settled for ${invoice.orgName} (${invoice.planId}).`,
    severity: "info",
  });
  persist();
  log.info("invoice settled", { reference, orgId: invoice.orgId });
  void invoicePaidEmail(invoice).catch(() => {});
  return { settled: true, alreadyPaid: false };
}

export type { PaymentProvider } from "./types";
