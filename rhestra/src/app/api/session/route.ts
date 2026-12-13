import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/server/rate-limit";
import { config } from "@/server/config";
import { logger } from "@/server/logger";
import {
  SESSION_COOKIE,
  createSession,
  readSessionFromRequest,
  sessionCookieOptions,
  type Role,
} from "@/server/session";
import { ACTION_ROLES } from "@/lib/protocol/rbac";
import { apiError, rateLimitedError } from "@/server/api-response";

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
  // Demo harness gate: POST /api/session mints a signed session for any
  // requested role without credentials. It is enabled ONLY when the server
  // was booted with RHESTRA_DEMO_SESSIONS=enabled (plus
  // RHESTRA_DEMO_SESSIONS_ALLOW_PROD=true under NODE_ENV=production; see
  // config.demoSessionsEnabled). Default off everywhere. When disabled we
  // answer 404 {"error":"not_found"} — the same shape as other missing
  // routes — so the endpoint is not advertised. GET (read own session,
  // including real auth sessions) and DELETE (clear cookie) stay ungated.
  if (!config.demoSessionsEnabled) {
    return NextResponse.json(
      { error: "not_found", message: "Demo session issuance is disabled." },
      { status: 404 }
    );
  }
  if (!rl.ok) {
    return rateLimitedError("rate_limited", rl.retryAfterSeconds, "Too many identity changes.");
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return apiError("invalid_body", parsed.error.issues.map((i) => i.message).join("; ") || undefined);
  }
  const { role, orgId, label, email } = parsed.data;
  // The demo body only accepts authenticated roles, so every issued
  // session carries a workspace: a known one when requested, else the
  // default. (Previously operator roles silently lost their orgId.)
  const effectiveOrg = ORGS.includes(orgId ?? "") ? orgId : "org_kilifi";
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
