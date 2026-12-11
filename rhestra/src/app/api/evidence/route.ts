import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getState } from "@/server/store";

export const dynamic = "force-dynamic";

/** Evidence Registry API: cross-commitment evidence and hash verification. */
export async function GET() {
  const s = getState();
  const registry = s.commitments.flatMap((c) =>
    c.evidence.map((e) => ({
      ...e,
      commitmentId: c.id,
      commitmentTitle: c.title,
      orgName: c.orgName,
      attestations: c.attestations.filter((a) => a.evidenceId === e.id),
    }))
  );
  return NextResponse.json({ registry, serverTime: Date.now() });
}
/** Verify a SHA-256 hash against the on-chain registry. */
const verifySchema = z.object({ sha256: z.string().max(256) });

/** Verify a SHA-256 hash against the on-chain registry. */
export async function POST(req: NextRequest) {
  const parsed = verifySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", message: "Send { sha256: string }." },
      { status: 400 }
    );
  }
  const hash = parsed.data.sha256.trim().toLowerCase();
  const s = getState();
  if (!/^[a-f0-9]{64}$/.test(hash)) {
    return NextResponse.json(
      { verified: false, reason: "Not a valid SHA-256 hex digest." },
      { status: 200 }
    );
  }
  const matches: { commitmentId: string; label: string; txHash: string; publishedAt: number }[] = [];
  for (const c of s.commitments) {
    for (const e of c.evidence) {
      if (e.sha256.toLowerCase() === hash) {
        matches.push({ commitmentId: c.id, label: e.label, txHash: e.txHash, publishedAt: e.publishedAt });
      }
    }
  }
  return NextResponse.json({
    verified: matches.length > 0,
    matches,
    reason: matches.length
      ? `Hash matches ${matches.length} published record(s).`
      : "Hash not found in the registry. It may belong to a document that was never published, or was altered.",
  });
}
