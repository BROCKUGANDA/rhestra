/**
 * Payment provider seam.
 *
 * Fiat settlement legs and subscription billing program against this
 * interface, never against Paystack directly - the same adapter discipline
 * the Cardano settlement side follows. Swap implementations per deployment
 * via configuration; neither implementation can alter protocol rules.
 */

export type PaymentMode = "live" | "test" | "sandbox";

export interface PaymentInitiation {
  reference: string;
  /** Minor units (e.g. cents for USD, kobo for NGN). Integers only. */
  amountMinor: number;
  currency: string;
  email: string;
  planId: string;
  orgId: string;
  metadata?: Record<string, string>;
  /** Where the provider returns the payer after checkout (Paystack appends ?reference=). */
  callbackUrl?: string;
}

export interface InitiateResult {
  provider: string;
  mode: PaymentMode;
  reference: string;
  /** Hosted checkout URL (Paystack). Sandbox flows omit this. */
  authorizationUrl?: string;
  sandbox?: boolean;
  note?: string;
}

export type PaymentStatus = "pending" | "success" | "failed";

export interface VerifyResult {
  status: PaymentStatus;
  reference: string;
  amountMinor?: number;
  paidAt?: number;
  raw?: unknown;
}

export interface WebhookVerdict {
  valid: boolean;
  reason?: string;
}

export interface PaymentProvider {
  readonly name: string;
  readonly mode: PaymentMode;
  readonly supportsWebhook: boolean;
  initiate(payment: PaymentInitiation): Promise<InitiateResult>;
  verify(reference: string): Promise<VerifyResult>;
  verifyWebhook(rawBody: string, signature: string | null): WebhookVerdict;
}
