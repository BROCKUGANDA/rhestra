import { NextResponse } from "next/server";
import { config } from "@/server/config";
import { PROTOCOL_VERSION } from "@/lib/protocol/types";

export const dynamic = "force-dynamic";

/**
 * OpenAPI 3.1 description of the RHESTRA gateway. Machine-readable, so
 * client SDKs can be generated against the live contract rather than a
 * hand-maintained document.
 */

const site = config.siteUrl;

function op(summary: string, description: string, method: "get" | "post", tag: string, body?: object) {
  return {
    [method]: {
      summary,
      description,
      tags: [tag],
      ...(body
        ? { requestBody: { required: true, content: { "application/json": { schema: body } } } }
        : {}),
      responses: {
        "200": { description: "Success", content: { "application/json": { schema: { type: "object" } } } },
        "403": { description: "Role not authorized for this action" },
        "422": { description: "Validator rejected the action" },
        "429": { description: "Rate limited" },
      },
    },
  };
}

export async function GET() {
  const spec = {
    openapi: "3.1.0",
    info: {
      title: "RHESTRA Gateway",
      version: PROTOCOL_VERSION,
      description:
        "Programmable liquidity coordination for Cardano: commitments, reservations, deterministic settlement waterfalls, evidence registry and subscription billing. Mutating endpoints require a signed session cookie (RBAC) and an optional x-idempotency-key header for exactly-once retries.",
    },
    servers: [{ url: site }],
    tags: [
      { name: "protocol", description: "Commitments, pools, settlements" },
      { name: "registry", description: "Evidence and attestations" },
      { name: "session", description: "Identity and RBAC" },
      { name: "billing", description: "Subscriptions via the payment provider seam" },
      { name: "operations", description: "Health and specification" },
    ],
    paths: {
      "/api/protocol": op("Protocol snapshot", "Full index: commitments, pools, reservations, params, events, chain.", "get", "protocol"),
      "/api/chain": op("Chain snapshot", "Preprod-shaped chain state.", "get", "protocol"),
      "/api/commitments": {
        ...op("List commitments", "Filter by status, category, orgId.", "get", "protocol"),
        ...op("Create draft commitment", "Journey A input. Members publish inside their own organization workspace.", "post", "protocol", {
          type: "object",
          required: ["title", "category", "asset", "targetAmount"],
          properties: {
            title: { type: "string", minLength: 6 },
            category: { type: "string", enum: ["renewable_energy", "smb_payments", "dao_treasury", "procurement", "infrastructure_milestones", "digital_services", "recurring_obligation"] },
            asset: { type: "string", enum: ["ada", "tusdm"] },
            targetAmount: { type: "integer", description: "Base units (lovelace / 1e6)" },
            orgId: { type: "string", description: "Governance role only" },
          },
        }),
      },
      "/api/commitments/{id}": op("Commitment detail", "Reservations and waterfall previews included.", "get", "protocol"),
      "/api/commitments/{id}/actions": op("Lifecycle dispatch", "publish, fund, settle_prepare, settle_execute, expire, dispute, resolve_fulfillment, late_settlement, recover, refund, attest_repayment, publish_evidence. RBAC-gated; idempotency supported via x-idempotency-key.", "post", "protocol", {
        type: "object",
        required: ["action"],
        properties: { action: { type: "string" } },
      }),
      "/api/waterfall": op("Waterfall preview", "Deterministic distribution for any repayment input.", "post", "protocol"),
      "/api/pools": {
        ...op("List pools", "Deposits, reservations, policies.", "get", "protocol"),
        ...op("Deposit or withdraw", "Policy-checked; only unreserved capital can leave.", "post", "protocol"),
      },
      "/api/stream": op("Event stream", "Server-Sent Events: chain ticks and protocol events.", "get", "protocol"),
      "/api/intelligence": {
        ...op("Analyst reports", "Six read-only agents.", "get", "protocol"),
        ...op("Run scenario", "Recompute the waterfall under alternative assumptions.", "post", "protocol"),
      },
      "/api/evidence": {
        ...op("Evidence registry", "All published hashes.", "get", "registry"),
        ...op("Verify a digest", "SHA-256 lookup against the registry.", "post", "registry"),
      },
      "/api/session": {
        ...op("Read session", "Current identity and capabilities.", "get", "session"),
        ...op("Issue session", "Role, org and email. Signed HttpOnly cookie.", "post", "session"),
        delete: { summary: "Sign out", tags: ["session"], responses: { "200": { description: "Cookie cleared" } } },
      },
      "/api/governance": {
        ...op("Read parameters", "Live protocol parameters.", "get", "protocol"),
        ...op("Submit parameter change", "Governance role required.", "post", "protocol"),
      },
      "/api/billing": {
        ...op("Billing state", "Plans, provider info, subscription, invoices.", "get", "billing"),
        ...op("Checkout / sandbox_pay / cancel", "Payments run through the provider seam (Paystack or sandbox).", "post", "billing"),
      },
      "/api/webhooks/paystack": op("Paystack webhook", "HMAC-SHA512 verified; idempotent per reference.", "post", "billing"),
      "/api/webhooks": op("Webhook catalog", "Subscriptions and signed test deliveries.", "get", "operations"),
      "/api/health": op("Health probe", "Uptime, chain state, provider mode.", "get", "operations"),
    },
  };
  return NextResponse.json(spec, { headers: { "Cache-Control": "public, max-age=300" } });
}
