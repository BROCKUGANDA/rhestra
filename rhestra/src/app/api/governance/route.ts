import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getChain, getState, persist, pushEvent } from "@/server/store";
import { requireCapability } from "@/server/authz";
import { readSessionFromRequest } from "@/server/session";
import { withProtocolLock } from "@/server/lock";
import { idempotencyKeyOf, findIdempotent, rememberIdempotent } from "@/server/idempotency";

export const dynamic = "force-dynamic";

export async function GET() {
  const s = getState();
  return NextResponse.json({ params: s.params, chain: getChain().snapshot() });
}

const PARAM_BOUNDS: Record<string, { min: number; max: number }> = {
  settlementFeeBps: { min: 0, max: 10_000 },
  originationFeeBps: { min: 0, max: 10_000 },
  minCollateralRatioBps: { min: 0, max: 50_000 },
  maxFundingWindowDays: { min: 1, max: 3650 },
  disputeBondLovelace: { min: 0, max: 100_000_000_000 },
};

const changeSchema = z
  .object({
    param: z.enum(["settlementFeeBps", "originationFeeBps", "minCollateralRatioBps", "maxFundingWindowDays", "disputeBondLovelace"]),
    value: z.number().int().min(0).max(100_000_000_000),
    proposal: z.string().min(6).max(240).optional(),
    approvedBy: z.string().max(80).optional(),
  })
  .superRefine((v, ctx) => {
    const bounds = PARAM_BOUNDS[v.param];
    if (v.value < bounds.min || v.value > bounds.max) {
      ctx.addIssue({ code: "custom", path: ["value"], message: `${v.param} must be between ${bounds.min} and ${bounds.max}.` });
    }
  });

/** Governance-approved parameter change (multi-sig simulated). RBAC: governance. */
export async function POST(req: NextRequest) {
  const rawBody = await req.json().catch(() => null);
  const digest = idempotencyKeyOf(req, rawBody);
  const session = readSessionFromRequest(req);
  try {
    requireCapability(session, "governance_update");
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Sign in required.";
    return NextResponse.json({ error: "forbidden_role", message: msg }, { status: 403 });
  }
  const cached = findIdempotent(digest);
  if (cached) {
    return new NextResponse(cached.body, {
      status: cached.status,
      headers: { "Content-Type": "application/json", "Idempotent-Replay": "true" },
    });
  }

  const parsed = changeSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") },
      { status: 400 }
    );
  }
  const { param, value } = parsed.data;

  const result = await withProtocolLock(async () => {
    const s = getState();
    const p = s.params as unknown as Record<string, number>;
    const from = p[param];
    p[param] = value;
    s.params.version += 1;
    s.params.updatedAt = Date.now();
    const txHash = getChain().txRef("governance", `${param}:${value}`).txHash;
    s.params.history.unshift({
      id: `PC-${100 + s.params.version}`,
      at: Date.now(),
      param,
      from: from.toLocaleString("en-US"),
      to: value.toLocaleString("en-US"),
      proposal: parsed.data.proposal ?? "Governance proposal (simulated multi-sig approval)",
      approvedBy: parsed.data.approvedBy ?? `Governance multi-sig (via ${session!.label})`,
      txHash,
    });
    pushEvent({
      at: Date.now(),
      type: "governance.param",
      summary: `${param} changed from ${from.toLocaleString("en-US")} to ${value.toLocaleString("en-US")}.`,
      severity: "info",
      actor: "governance",
    });
    persist();
    return NextResponse.json({ ok: true, params: s.params, txHash });
  });

  rememberIdempotent(digest, result.status, JSON.stringify(await result.clone().json()));
  return result;
}
