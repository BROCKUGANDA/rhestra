import { NextRequest, NextResponse } from "next/server";
import { ProtocolError, getCommitment, getReservations, previewWaterfall } from "@/server/engine";
import { getState } from "@/server/store";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!/^CM-[A-Z0-9]{4,10}$/.test(id)) {
    return NextResponse.json({ error: "bad_id", message: "Malformed commitment id." }, { status: 400 });
  }
  try {
    const commitment = getCommitment(id);
    const s = getState();
    const reservations = getReservations(id);
    const principal = reservations
      .filter((r) => r.status === "active")
      .reduce((x, r) => x + r.amount, 0);
    const yieldDue = reservations
      .filter((r) => r.status === "active")
      .reduce((x, r) => x + Math.floor((r.amount * r.yieldBps) / 10_000), 0);
    const wfFull = previewWaterfall(id, principal + yieldDue);
    const partialInput = Math.floor((principal + yieldDue) * 0.7);
    const wfPartial = previewWaterfall(id, partialInput);
    const neighborIds = [...commitment.graph.dependsOn, ...commitment.graph.blocks];
    const graphNeighbors = s.commitments.filter((c) => neighborIds.includes(c.id));
    return NextResponse.json({
      commitment,
      reservations,
      pools: s.pools,
      waterfallPreview: {
        atFullTarget: {
          inputAmount: wfFull.inputAmount,
          asset: wfFull.asset,
          lines: wfFull.lines,
          feesTotal: wfFull.feesTotal,
          providersTotal: wfFull.providersTotal,
          conservation: wfFull.conservation,
          shortfall: wfFull.shortfall,
        },
        atPartial: {
          inputAmount: wfPartial.inputAmount,
          asset: wfPartial.asset,
          lines: wfPartial.lines,
          feesTotal: wfPartial.feesTotal,
          providersTotal: wfPartial.providersTotal,
          conservation: wfPartial.conservation,
          shortfall: wfPartial.shortfall,
        },
      },
      graphNeighbors,
    });
  } catch (e) {
    if (e instanceof ProtocolError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: 404 });
    }
    return NextResponse.json({ error: "internal", message: "Failed to load this commitment." }, { status: 500 });
  }
}
