import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { previewWaterfall } from "@/server/engine";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  commitmentId: z.string().regex(/^CM-[A-Z0-9]{4,10}$/),
  input: z.number().int().min(0).max(1_000_000_000_000_000),
  penaltyBps: z.number().int().min(0).max(50_000).optional(),
});

/** Deterministic waterfall preview for arbitrary repayment inputs. */
export async function POST(req: NextRequest) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", message: "Send { commitmentId, input, penaltyBps? } with bounded numeric values." },
      { status: 400 }
    );
  }
  const { commitmentId, input, penaltyBps } = parsed.data;
  try {
    const wf = previewWaterfall(commitmentId, input, penaltyBps);
    return NextResponse.json({ waterfall: wf });
  } catch {
    // Never surface engine internals to API clients.
    return NextResponse.json(
      { error: "preview_failed", message: "Waterfall preview failed for this commitment and input." },
      { status: 400 }
    );
  }
}
