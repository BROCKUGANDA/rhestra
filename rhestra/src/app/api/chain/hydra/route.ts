import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/server/authz";
import { clientIp, rateLimit } from "@/server/rate-limit";
import { readSessionFromRequest } from "@/server/session";
import { getOperatorWallet, isOperatorWalletConfigured } from "@/server/chain/operator-wallet";
import { depositPlainUtxo, getHydraStatus, hydraCommand, HydraError, isHydraConfigured } from "@/server/chain/hydra";

export const dynamic = "force-dynamic";

/** Hydra Head status (read-only; safe unauthenticated like /api/chain). */
export async function GET() {
  const status = await getHydraStatus();
  return NextResponse.json({ hydra: status });
}

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["init", "close", "fanout"]) }),
  z.object({ action: z.literal("deposit"), utxo: z.record(z.string(), z.unknown()) }),
]);

/** Head lifecycle commands + plain-UTxO deposit (operator-gated). */
export async function POST(req: NextRequest) {
  const rl = rateLimit(`chain-hydra:${clientIp(req)}`, { limit: 10, windowMs: 60_000 });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: "Too many Hydra actions; slow down." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } },
    );
  }
  if (!isHydraConfigured()) {
    return NextResponse.json(
      { error: "not_found", message: "Hydra is not configured on this server. Set HYDRA_API_URL to a reachable hydra-node API (see docs/HYDRA.md)." },
      { status: 404 },
    );
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Invalid Hydra action." }, { status: 400 });
  }
  try {
    requireCapability(readSessionFromRequest(req), "publish");
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Sign in required.";
    return NextResponse.json({ error: "forbidden_role", message: msg }, { status: 403 });
  }
  try {
    if (parsed.data.action === "deposit") {
      if (!isOperatorWalletConfigured()) {
        return NextResponse.json({ error: "not_found", message: "Operator wallet is not configured on this server." }, { status: 404 });
      }
      const operator = await getOperatorWallet();
      await depositPlainUtxo(parsed.data.utxo, operator);
      return NextResponse.json({ ok: true, action: "deposit", note: "Deposit submitted to L1; spendable on L2 after CommitFinalized." });
    }
    const { status } = await hydraCommand(parsed.data.action);
    return NextResponse.json({ ok: true, action: parsed.data.action, nodeStatus: status });
  } catch (e) {
    if (e instanceof HydraError) {
      const status = e.stage === "unconfigured" ? 404 : e.stage === "unreachable" ? 502 : 422;
      return NextResponse.json({ error: e.stage, message: e.message }, { status });
    }
    return NextResponse.json({ error: "hydra_failed", message: "Hydra action failed." }, { status: 422 });
  }
}
