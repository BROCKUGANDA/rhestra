import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { depositToPool, getPools, ProtocolError, withdrawFromPool } from "@/server/engine";
import { requireCapability } from "@/server/authz";
import { readSessionFromRequest } from "@/server/session";
import { withProtocolLock } from "@/server/lock";
import { idempotencyKeyOf, findIdempotent, rememberIdempotent } from "@/server/idempotency";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ pools: getPools() });
}

const poolSchema = z.object({
  action: z.enum(["deposit", "withdraw"]),
  poolId: z.string().regex(/^pool_[a-z0-9]+$/),
  amount: z.number().int().positive().max(100_000_000_000_000),
  providerId: z.string().max(40).optional(),
  providerLabel: z.string().max(80).optional(),
});

export async function POST(req: NextRequest) {
  const rawBody = await req.json().catch(() => null);
  const digest = idempotencyKeyOf(req, rawBody);
  const parsed = poolSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") },
      { status: 400 }
    );
  }
  const body = parsed.data;
  try {
    const session = readSessionFromRequest(req);
    requireCapability(session, body.action === "deposit" ? "pool_deposit" : "pool_withdraw");
    const cached = findIdempotent(digest);
    if (cached) {
      return new NextResponse(cached.body, {
        status: cached.status,
        headers: { "Content-Type": "application/json", "Idempotent-Replay": "true" },
      });
    }
    const result = await withProtocolLock(() =>
      body.action === "deposit"
        ? depositToPool(
            body.poolId,
            body.providerId ?? session!.providerId,
            body.providerLabel ?? session!.label,
            body.amount
          )
        : withdrawFromPool(body.poolId, body.providerId ?? session!.providerId, body.amount)
    );
    const res = NextResponse.json(result);
    rememberIdempotent(digest, 200, JSON.stringify(result));
    return res;
  } catch (e) {
    if (e instanceof ProtocolError) {
      const status = e.code === "forbidden_role" || e.code === "unauthorized_actor" ? 403 : 422;
      const res = NextResponse.json({ error: e.code, message: e.message }, { status });
      rememberIdempotent(digest, status, JSON.stringify({ error: e.code, message: e.message }));
      return res;
    }
    return NextResponse.json({ error: "internal", message: "The pool engine failed to process this request." }, { status: 500 });
  }
}
