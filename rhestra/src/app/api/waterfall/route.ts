import { NextRequest, NextResponse } from "next/server";
import { previewWaterfall } from "@/server/engine";

export const dynamic = "force-dynamic";

/** Deterministic waterfall preview for arbitrary repayment inputs. */
export async function POST(req: NextRequest) {
  const body = await req.json();
  try {
    const wf = previewWaterfall(
      String(body.commitmentId),
      Math.max(0, Math.round(body.input ?? 0)),
      body.penaltyBps ? Number(body.penaltyBps) : undefined
    );
    return NextResponse.json({ waterfall: wf });
  } catch (e) {
    return NextResponse.json(
      { error: "preview_failed", message: e instanceof Error ? e.message : "Preview failed" },
      { status: 400 }
    );
  }
}
