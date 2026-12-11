import { NextRequest, NextResponse } from "next/server";
import { allReports, scenarioAnalyst } from "@/server/intelligence";
import { previewWaterfall } from "@/server/engine";
import { getState } from "@/server/store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const orgId = req.nextUrl.searchParams.get("orgId") ?? undefined;
  return NextResponse.json({ reports: allReports(orgId) });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  if (body.action === "scenario") {
    const fraction = Math.min(120, Math.max(0, Number(body.repaymentFraction ?? 100)));
    const shift = Math.round(Number(body.maturityShiftDays ?? 0));
    const commitmentId = String(body.commitmentId);
    const report = scenarioAnalyst(commitmentId, fraction, shift);
    // Include the exact waterfall lines so the console can render them.
    let waterfall = null;
    try {
      const s = getState();
      const active = s.reservations.filter((r) => r.commitmentId === commitmentId && r.status === "active");
      const principal = active.reduce((x, r) => x + r.amount, 0);
      const input = Math.max(1, Math.floor((principal * fraction) / 100));
      const wf = previewWaterfall(commitmentId, input);
      waterfall = {
        lines: wf.lines,
        asset: wf.asset,
        inputAmount: wf.inputAmount,
        conservation: wf.conservation,
        shortfall: wf.shortfall,
      };
    } catch {
      waterfall = null;
    }
    return NextResponse.json({ report, waterfall });
  }
  return NextResponse.json({ error: "unknown_action", message: "Use action=scenario." }, { status: 400 });
}

