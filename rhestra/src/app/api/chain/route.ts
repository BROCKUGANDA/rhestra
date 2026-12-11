import { NextResponse } from "next/server";
import { refreshChain } from "@/server/store";

export const dynamic = "force-dynamic";

/**
 * Chain tip snapshot. Awaits a bounded Koios refresh (cached 20s) when
 * configured; on any read failure the snapshot honestly reports
 * mode:"simulated" (ChainSim fallback), never a faked "preprod".
 */
export async function GET() {
  try {
    return NextResponse.json({ chain: await refreshChain() });
  } catch {
    return NextResponse.json({ error: "internal", message: "Chain snapshot unavailable." }, { status: 500 });
  }
}
