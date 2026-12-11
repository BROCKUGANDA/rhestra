import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getState, pushEvent } from "@/server/store";
import { getCommitments } from "@/server/engine";
import { requireCapability } from "@/server/authz";
import { readSessionFromRequest } from "@/server/session";
import { withProtocolLock } from "@/server/lock";
import { idempotencyKeyOf, findIdempotent, rememberIdempotent } from "@/server/idempotency";
import { config } from "@/server/config";
import { logger } from "@/server/logger";

const log = logger("commitments");

export const dynamic = "force-dynamic";

/** List commitments with lightweight server-side filtering. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  let list = getCommitments();
  const status = q.get("status");
  const category = q.get("category");
  const orgId = q.get("orgId");
  if (status) list = list.filter((c) => c.status === status);
  if (category) list = list.filter((c) => c.category === category);
  if (orgId) list = list.filter((c) => c.orgId === orgId);
  return NextResponse.json({ commitments: list });
}

const createSchema = z.object({
  title: z.string().min(6).max(140),
  description: z.string().max(2000).optional(),
  category: z.enum([
    "renewable_energy",
    "smb_payments",
    "dao_treasury",
    "procurement",
    "infrastructure_milestones",
    "digital_services",
    "recurring_obligation",
  ]),
  asset: z.enum(["ada", "tusdm"]),
  targetAmount: z.number().int().min(10_000_000).max(100_000_000_000_000),
  riskCategory: z.enum(["minimal", "low", "moderate", "elevated"]).optional(),
  maturityAt: z.number().int().min(0).max(4_102_444_800_000).optional(),
  fundingWindow: z
    .object({
      opensAt: z.number().int().min(0).max(4_102_444_800_000),
      closesAt: z.number().int().min(0).max(4_102_444_800_000),
    })
    .refine((w) => w.closesAt > w.opensAt, { message: "Funding window closes before it opens." })
    .optional(),
  beneficiary: z
    .object({ label: z.string().max(80), address: z.string().max(120) })
    .optional(),
  collateralAmount: z.number().int().min(0).max(100_000_000_000_000).optional(),
  requiredRatioBps: z.number().int().min(10_000).max(50_000).optional(),
  fees: z
    .object({
      originationBps: z.number().int().min(0).max(5_000),
      settlementBps: z.number().int().min(0).max(5_000),
      providerYieldBps: z.number().int().min(0).max(50_000),
    })
    .optional(),
  graph: z.object({ dependsOn: z.array(z.string().regex(/^CM-[A-Z0-9]{4,10}$/)).max(10), blocks: z.array(z.string()).max(10) }).optional(),
  orgId: z.string().regex(/^org_[a-z0-9]+$/).optional(),
});

/** Create a draft commitment (Journey A, steps 1-9 output). Org-scoped. */
export async function POST(req: NextRequest) {
  const rawBody = await req.json().catch(() => null);
  const session = readSessionFromRequest(req);
  try {
    requireCapability(session, "create_commitment");
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Sign in required.";
    return NextResponse.json({ error: "forbidden_role", message: msg }, { status: 403 });
  }

  const parsed = createSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") },
      { status: 400 }
    );
  }
  const body = parsed.data;
  // Digest covers the actual body (previously null, so distinct creates
  // sharing a key collided) and replay is served only after authz above.
  const digest = idempotencyKeyOf(req, rawBody);
  const cached = findIdempotent(digest);
  if (cached) {
    return new NextResponse(cached.body, {
      status: cached.status,
      headers: { "Content-Type": "application/json", "Idempotent-Replay": "true" },
    });
  }

  // Members always publish inside their own organization workspace;
  // governance may choose the workspace explicitly.
  const orgId =
    session!.role === "governance" && body.orgId
      ? body.orgId
      : session!.orgId ?? getState().organizations[0].id;

  const result = await withProtocolLock(async () => {
    const s = getState();
    const id = `CM-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const org = s.organizations.find((o) => o.id === orgId) ?? s.organizations[0];
    const now = Date.now();
    const c = {
      id,
      orgId: org.id,
      orgName: org.name,
      title: body.title,
      description: body.description ?? "",
      category: body.category,
      asset: body.asset,
      targetAmount: body.targetAmount,
      fundedAmount: 0,
      returnedAmount: 0,
      status: "draft" as const,
      riskCategory: body.riskCategory ?? "low",
      createdAt: now,
      maturityAt: body.maturityAt ?? now + 30 * 86_400_000,
      fundingWindow: body.fundingWindow ?? {
        opensAt: now + 3_600_000,
        closesAt: now + 14 * 86_400_000,
      },
      beneficiary: body.beneficiary ?? { label: "Beneficiary", address: "addr_test1qzben00" },
      originator: { label: org.name, address: org.address },
      collateral: {
        requiredRatioBps: body.requiredRatioBps ?? 11_000,
        postedAmount: body.collateralAmount ?? 0,
        postedAsset: body.asset,
      },
      fees: body.fees ?? { originationBps: 40, settlementBps: 25, providerYieldBps: 520 },
      evidence: [],
      attestations: [],
      graph: body.graph ?? { dependsOn: [], blocks: [] },
      txs: [],
      version: 1,
    };
    s.commitments.push(c);
    pushEvent({
      at: now,
      type: "commitment.drafted",
      summary: `${id} drafted in Commitment Studio: ${c.title}.`,
      severity: "info",
      commitmentId: id,
      actor: "originator",
    });
    return NextResponse.json({ commitment: c }, { status: 201 });
  });

  rememberIdempotent(digest, result.status, JSON.stringify(await result.clone().json()));
  if (config.nodeEnv !== "production") log.debug("draft created", { orgId });
  return result;
}
