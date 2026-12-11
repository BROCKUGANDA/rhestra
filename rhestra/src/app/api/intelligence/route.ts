import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { allReports, scenarioAnalyst } from "@/server/intelligence";
import { previewWaterfall } from "@/server/engine";
import { getState } from "@/server/store";

export const dynamic = "force-dynamic";

const scenarioSchema = z.object({
  action: z.literal("scenario"),
  commitmentId: z.string().regex(/^CM-[A-Z0-9]{4,10}$/),
  repaymentFraction: z.number().min(0).max(120).optional(),
  maturityShiftDays: z.number().int().min(-3650).max(3650).optional(),
});

export async function GET(req: NextRequest) {
  const orgIdParam = req.nextUrl.searchParams.get("orgId");
  if (orgIdParam !== null && !/^org_[a-z0-9]+$/.test(orgIdParam)) {
    return NextResponse.json({ error: "invalid_org", message: "Malformed orgId." }, { status: 400 });
  }
  return NextResponse.json({ reports: allReports(orgIdParam ?? undefined) });
}

export async function POST(req: NextRequest) {
  const parsed = scenarioSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", message: "Send { action: \"scenario\", commitmentId, repaymentFraction?, maturityShiftDays? }." },
      { status: 400 }
    );
  }
  const { commitmentId } = parsed.data;
  const fraction = parsed.data.repaymentFraction ?? 100;
  const shift = parsed.data.maturityShiftDays ?? 0;
  {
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
}

