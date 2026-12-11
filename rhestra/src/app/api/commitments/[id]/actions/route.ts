import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  ProtocolError,
  authorizeLateSettlement,
  authorizeRecovery,
  authorizeRepayment,
  executeRefund,
  executeSettlement,
  expireCommitment,
  fundCommitment,
  prepareSettlement,
  publishCommitment,
  publishEvidence,
  raiseDispute,
  resolveToFulfillment,
} from "@/server/engine";
import { requireCapability, requireOrgScope } from "@/server/authz";
import { readSessionFromRequest } from "@/server/session";
import { withProtocolLock } from "@/server/lock";
import { findIdempotent, idempotencyKeyOf, rememberIdempotent } from "@/server/idempotency";
import { getState } from "@/server/store";
import { logger } from "@/server/logger";

export const dynamic = "force-dynamic";

const log = logger("commitments:actions");

/**
 * Single lifecycle dispatch: every protocol action a wallet can authorize.
 * Layers, in order: same-origin (middleware) -> rate limit (middleware) ->
 * idempotency -> session/RBAC -> org scope -> zod payload validation ->
 * protocol lock -> engine state machine -> idempotent response.
 */

const bodySchema = z.object({
  action: z.string().max(40),
  // fund
  amount: z.number().int().positive().max(1_000_000_000_000_000).optional(),
  poolId: z.string().regex(/^pool_[a-z0-9]+$/).max(40).optional(),
  yieldBps: z.number().int().min(0).max(50_000).optional(),
  providerId: z.string().max(40).optional(),
  providerLabel: z.string().max(80).optional(),
  // settlement
  repaymentInput: z.number().int().positive().max(1_000_000_000_000_000).optional(),
  // dispute
  penaltyBps: z.number().int().min(0).max(10_000).optional(),
  note: z.string().max(400).optional(),
  // evidence
  label: z.string().min(1).max(120).optional(),
  content: z.string().max(8_000).optional(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  contentType: z.string().max(80).optional(),
  sizeBytes: z.number().int().min(0).max(100_000_000).optional(),
  disclosedTo: z.enum(["public", "counterparties"]).optional(),
  address: z.string().max(120).optional(),
});

const ACTION_CAPABILITY = {
  publish: "publish",
  fund: "fund",
  settle_prepare: "settle_prepare",
  settle_execute: "settle_execute",
  expire: "expire",
  dispute: "dispute",
  resolve_fulfillment: "resolve_fulfillment",
  late_settlement: "late_settlement",
  recover: "recover",
  refund: "refund",
  attest_repayment: "attest_repayment",
  publish_evidence: "publish",
} as const;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!/^CM-[A-Z0-9]{4,10}$/.test(id)) {
    return NextResponse.json({ error: "bad_id", message: "Malformed commitment id." }, { status: 400 });
  }
  const rawBody = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") },
      { status: 400 }
    );
  }
  const body = parsed.data;
  const digest = idempotencyKeyOf(req, { commitmentId: id, body: rawBody });

  try {
    const capability = ACTION_CAPABILITY[body.action as keyof typeof ACTION_CAPABILITY];
    if (!capability) {
      return NextResponse.json(
        { error: "unknown_action", message: `Unknown protocol action: ${body.action}` },
        { status: 400 }
      );
    }
    const session = readSessionFromRequest(req);
    requireCapability(session, capability);
    const commitment = getState().commitments.find((c) => c.id === id);
    if (!commitment) {
      return NextResponse.json({ error: "not_found", message: `Commitment ${id} not found.` }, { status: 404 });
    }
    if (capability === "publish") requireOrgScope(session!, commitment.orgId);
    // Replay only after capability + org scope checks pass.
    const cached = findIdempotent(digest);
    if (cached) {
      return new NextResponse(cached.body, {
        status: cached.status,
        headers: { "Content-Type": "application/json", "Idempotent-Replay": "true" },
      });
    }
    if (body.action === "fund" && body.amount === undefined) {
      return NextResponse.json({ error: "invalid_body", message: "fund requires amount." }, { status: 400 });
    }
    if (body.action === "publish_evidence" && !body.sha256) {
      return NextResponse.json({ error: "invalid_body", message: "publish_evidence requires a sha256 digest." }, { status: 400 });
    }

    const result = await withProtocolLock(async () => {
      switch (body.action) {
        case "publish":
          return publishCommitment(id, body.address ?? session!.label);
        case "fund":
          return fundCommitment(
            id,
            body.providerId ?? session!.providerId,
            body.providerLabel ?? session!.label,
            body.amount!,
            body.poolId,
            body.yieldBps
          );
        case "settle_prepare":
          return prepareSettlement(id, body.repaymentInput ?? Math.round(commitment.fundedAmount * 1.05));
        case "settle_execute":
          return executeSettlement(id);
        case "expire":
          return expireCommitment(id);
        case "dispute":
          return raiseDispute(id, body.note ?? "");
        case "resolve_fulfillment":
          return resolveToFulfillment(id);
        case "late_settlement":
          return authorizeLateSettlement(id, body.penaltyBps ?? 0);
        case "recover":
          return authorizeRecovery(id);
        case "refund":
          return executeRefund(id);
        case "attest_repayment":
          return authorizeRepayment(id, body.note ?? "");
        case "publish_evidence":
          return publishEvidence(
            id,
            body.label ?? "Document",
            body.content ?? "",
            body.contentType ?? "application/pdf",
            body.sizeBytes ?? 0,
            body.disclosedTo === "public" ? "public" : "counterparties",
            body.sha256!
          );
        default:
          throw new ProtocolError(`Unknown protocol action: ${body.action}`, "guard_failed");
      }
    });

    const res = NextResponse.json(result);
    rememberIdempotent(digest, 200, JSON.stringify(result));
    return res;
  } catch (e) {
    if (e instanceof ProtocolError) {
      const status = e.code === "forbidden_role" || e.code === "unauthorized_actor" ? 403 : 422;
      log.info("action rejected", { id, code: e.code });
      const res = NextResponse.json({ error: e.code, message: e.message }, { status });
      rememberIdempotent(digest, status, JSON.stringify({ error: e.code, message: e.message }));
      return res;
    }
    log.error("action crashed", { id, err: String(e) });
    return NextResponse.json(
      { error: "internal", message: "The protocol engine failed to process this action." },
      { status: 500 }
    );
  }
}
