import { NextRequest, NextResponse } from "next/server";
import { connectWallet, discoverWallets, signAndSubmit, type SimulateMode } from "@/server/wallets";

export const dynamic = "force-dynamic";

/** CIP-30-shaped wallet discovery. */
export async function GET(req: NextRequest) {
  const mode = (req.nextUrl.searchParams.get("simulate") ?? "normal") as SimulateMode;
  return NextResponse.json({ wallets: discoverWallets(mode) });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const mode = (body.simulate ?? "normal") as SimulateMode;
  if (body.action === "connect") {
    const result = await connectWallet(String(body.walletId), mode);
    if (!result.ok) {
      const status = result.code === "timeout" ? 504 : 422;
      return NextResponse.json(result, { status });
    }
    return NextResponse.json(result);
  }
  if (body.action === "sign") {
    const result = signAndSubmit({
      mode,
      amountLovelace: Math.round(body.amountLovelace ?? 0),
      purpose: String(body.purpose ?? "tx"),
    });
    if (!result.ok) {
      return NextResponse.json(result, { status: 422 });
    }
    return NextResponse.json(result);
  }
  return NextResponse.json({ error: "unknown_action", message: "Use connect or sign." }, { status: 400 });
}
