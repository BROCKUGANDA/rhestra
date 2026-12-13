import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectWallet, discoverWallets, signAndSubmit } from "@/server/wallets";
import { config } from "@/server/config";

export const dynamic = "force-dynamic";

/**
 * Server-side CIP-30 simulation (demo only). A server can never reach a
 * browser wallet extension, so real discovery/connection happens client-side
 * (window.cardano in lib/client/store.tsx). This route exists solely to
 * exercise design-system failure states and is disabled unless demo mode is
 * explicitly enabled (RHESTRA_DEMO_SESSIONS=enabled).
 */
function simulationEnabled(): boolean {
  return config.demoSessionsEnabled;
}

const simulateSchema = z.enum(["normal", "no_wallets", "rejected", "wrong_network", "timeout", "insufficient_ada"]);

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("connect"),
    walletId: z.string().min(1).max(40),
    simulate: simulateSchema.optional(),
  }),
  z.object({
    action: z.literal("sign"),
    amountLovelace: z.number().int().min(0).max(1_000_000_000_000_000),
    purpose: z.string().max(120).optional(),
    simulate: simulateSchema.optional(),
  }),
]);

/** CIP-30-shaped wallet discovery (demo simulation only). */
export async function GET(req: NextRequest) {
  const parsed = simulateSchema.safeParse(req.nextUrl.searchParams.get("simulate") ?? "normal");
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_simulate_mode", message: "Unknown simulate mode." }, { status: 400 });
  }
  if (!simulationEnabled()) {
    return NextResponse.json({ wallets: [], simulationEnabled: false });
  }
  return NextResponse.json({ wallets: discoverWallets(parsed.data), simulationEnabled: true });
}

export async function POST(req: NextRequest) {
  if (!simulationEnabled()) {
    return NextResponse.json(
      { error: "not_found", message: "Wallet simulation is disabled. Connect a real CIP-30 wallet in the browser." },
      { status: 404 }
    );
  }
  const parsed = postSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", message: "Send { action: \"connect\", walletId } or { action: \"sign\", amountLovelace } with bounded values." },
      { status: 400 }
    );
  }
  const body = parsed.data;
  const mode = body.simulate ?? "normal";
  if (body.action === "connect") {
    const result = await connectWallet(body.walletId, mode);
    if (!result.ok) {
      const status = result.code === "timeout" ? 504 : 422;
      return NextResponse.json(result, { status });
    }
    return NextResponse.json(result);
  }
  if (body.action === "sign") {
    const result = signAndSubmit({
      mode,
      amountLovelace: body.amountLovelace,
      purpose: body.purpose ?? "tx",
    });
    if (!result.ok) {
      return NextResponse.json(result, { status: 422 });
    }
    return NextResponse.json(result);
  }
}
