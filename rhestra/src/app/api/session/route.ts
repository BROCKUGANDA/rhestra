import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/server/rate-limit";
import { logger } from "@/server/logger";
import {
  SESSION_COOKIE,
  createSession,
  readSessionFromRequest,
  sessionCookieOptions,
  type Role,
} from "@/server/session";
import { ACTION_ROLES } from "@/lib/protocol/rbac";

export const dynamic = "force-dynamic";

const log = logger("session");

const ORGS = ["org_kilifi", "org_solara", "org_amani", "org_horizon", "org_dao", "org_mwangaza", "org_rhestra"];

const bodySchema = z.object({
  role: z.enum(["member", "oracle", "arbitrator", "governance"]),
  orgId: z.string().regex(/^org_[a-z0-9]+$/).optional(),
  label: z.string().min(1).max(80).optional(),
  email: z.string().email().max(120).optional(),
});

export async function GET(req: NextRequest) {
  const session = readSessionFromRequest(req);
  return NextResponse.json({
    session: session ?? {
      sid: "visitor",
      role: "visitor" as Role,
      providerId: "p_demo",
      label: "Visitor",
      iat: 0,
      exp: 0,
    },
    capabilities: session ? Object.entries(ACTION_ROLES).filter(([, roles]) => roles.includes(session.role)).map(([a]) => a) : [],
  });
}

export async function POST(req: NextRequest) {
  const rl = rateLimit(`session:${clientIp(req)}`, { limit: 30, windowMs: 60_000 });
  if (!rl.ok) {
    return NextResponse.json({ error: "rate_limited", message: "Too many identity changes." }, { status: 429 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", message: parsed.error.issues.map((i) => i.message).join("; ") || "Invalid session request." },
      { status: 400 }
    );
  }
  const { role, orgId, label, email } = parsed.data;
  const effectiveOrg = ORGS.includes(orgId ?? "") ? orgId : role === "member" ? "org_kilifi" : undefined;
  const { token, payload } = createSession({
    role,
    orgId: effectiveOrg,
    label: label ?? role,
    email,
  });
  const res = NextResponse.json({ ok: true, session: payload });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  log.info("session issued", { role, orgId: payload.orgId });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true, session: null });
  res.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions(), maxAge: 0 });
  return res;
}
