import { NextRequest, NextResponse } from "next/server";
import { config } from "@/server/config";
import { clientIp, rateLimit } from "@/server/rate-limit";
import { getState } from "@/server/store";
import { SESSION_COOKIE, createSession, sessionCookieOptions } from "@/server/session";
import { logger } from "@/server/logger";

export const dynamic = "force-dynamic";

const log = logger("auth:demo-login");

/**
 * One-click demo login for judges.
 *
 * Deliberately narrower than the demo-session harness: it takes no role or
 * org input and always issues a member session for the first workspace, so
 * it can be enabled on a public demo deployment without letting anyone mint
 * governance/oracle/arbitrator sessions. Default OFF; requires
 * RHESTRA_DEMO_LOGIN=enabled. Answers 404 when disabled, like other
 * feature-off routes.
 */
export async function POST(req: NextRequest) {
  if (!config.demoLoginEnabled) {
    return NextResponse.json(
      { error: "not_found", message: "Demo login is disabled on this deployment." },
      { status: 404 }
    );
  }
  const rl = rateLimit(`demo-login:${clientIp(req)}`, { limit: 20, windowMs: 60_000 });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: "Too many demo logins; slow down." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const org = getState().organizations[0];
  const { token, payload } = createSession({
    role: "member",
    orgId: org?.id ?? "org_kilifi",
    label: "Judge demo",
  });
  const res = NextResponse.json({
    ok: true,
    demo: true,
    session: payload,
    workspace: org?.name ?? payload.orgId,
  });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  log.info("demo login issued", { orgId: payload.orgId });
  return res;
}
