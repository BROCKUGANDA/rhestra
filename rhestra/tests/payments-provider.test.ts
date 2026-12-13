import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getPaymentProvider, paymentProviderInfo } from "@/server/payments";

/**
 * Provider selection must never silently fall back to the sandbox ledger:
 * without Paystack keys and without an explicit opt-in, billing is
 * unavailable (null provider) rather than free.
 */

const saved = { ...process.env };

beforeEach(() => {
  delete process.env.PAYSTACK_SECRET_KEY;
  delete process.env.RHESTRA_PAYMENTS_SANDBOX;
  delete process.env.RHESTRA_PAYMENTS_SANDBOX_ALLOW_PROD;
});

afterEach(() => {
  process.env = { ...saved };
});

describe("payment provider selection", () => {
  it("is unconfigured in production without Paystack keys or explicit sandbox", () => {
    process.env.NODE_ENV = "production";
    expect(getPaymentProvider()).toBeNull();
    expect(paymentProviderInfo()).toMatchObject({ mode: "unconfigured", supportsWebhook: false });
  });

  it("uses the sandbox only when explicitly enabled outside production", () => {
    process.env.NODE_ENV = "development";
    process.env.RHESTRA_PAYMENTS_SANDBOX = "enabled";
    expect(getPaymentProvider()?.mode).toBe("sandbox");
  });

  it("refuses the sandbox in production unless ALLOW_PROD is set", () => {
    process.env.NODE_ENV = "production";
    process.env.RHESTRA_PAYMENTS_SANDBOX = "enabled";
    expect(getPaymentProvider()).toBeNull();
    process.env.RHESTRA_PAYMENTS_SANDBOX_ALLOW_PROD = "true";
    expect(getPaymentProvider()?.mode).toBe("sandbox");
  });
});
