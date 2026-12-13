import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/server/rate-limit";
import { logger } from "@/server/logger";
import { verifyCredentials } from "@/server/accounts";
import { SESSION_COOKIE, createSession, sessionCookieOptions } from "@/server/session";
import { signInNoticeEmail } from "@/server/email";
import { apiError, rateLimitedError } from "@/server/api-response";

export const dynamic = "force-dynamic";

const log = logger("auth:signin");

const bodySchema = z.object({
  email: z.string().email().max(120),
  password: z.string().min(1).max(128),
});

export async function POST(req: Request) {
  const rl = rateLimit(`signin:${clientIp(req)}`, { limit: 10, windowMs: 60_000 });
  if (!rl.ok) {
    return rateLimitedError("rate_limited", rl.retryAfterSeconds);
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return apiError("invalid_body", "Enter a valid email and password.");
  }

  const result = await verifyCredentials(req, parsed.data.email, parsed.data.password);
  if (!result.ok) {
    if (result.code === "rate_limited" || result.code === "locked") {
      return rateLimitedError(result.code, result.retryAfterSeconds);
    }
    // Uniform message: never reveal whether the email exists.
    return apiError("invalid_credentials");
  }

  const account = result.account;
  const { token, payload } = createSession({
    role: account.role ?? "member",
    orgId: account.orgId,
    label: account.label,
    email: account.email,
  });
  const res = NextResponse.json({ ok: true, session: payload });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  log.info("signin issued session", { workspace: account.orgId });
  // Security notice: tell the account owner a session was opened. Fail-soft
  // (never awaited into the response path, never breaks sign-in).
  void signInNoticeEmail(account.email, {
    workspace: account.orgId,
    ip: clientIp(req),
    at: new Date(),
  }).catch(() => {});
  return res;
}
