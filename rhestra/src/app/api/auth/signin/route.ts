import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/server/rate-limit";
import { logger } from "@/server/logger";
import { verifyCredentials } from "@/server/accounts";
import { SESSION_COOKIE, createSession, sessionCookieOptions } from "@/server/session";

export const dynamic = "force-dynamic";

const log = logger("auth:signin");

const bodySchema = z.object({
  email: z.string().email().max(120),
  password: z.string().min(1).max(128),
});

export async function POST(req: Request) {
  const rl = rateLimit(`signin:${clientIp(req)}`, { limit: 10, windowMs: 60_000 });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: "Too many sign-in attempts. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", message: "Enter a valid email and password." },
      { status: 400 }
    );
  }

  const result = await verifyCredentials(req, parsed.data.email, parsed.data.password);
  if (!result.ok) {
    if (result.code === "rate_limited" || result.code === "locked") {
      return NextResponse.json(
        {
          error: result.code,
          message:
            result.code === "locked"
              ? "Account temporarily locked after repeated failures. Try again in a few minutes."
              : "Too many attempts. Try again shortly.",
        },
        { status: 429, headers: result.retryAfterSeconds ? { "Retry-After": String(result.retryAfterSeconds) } : undefined }
      );
    }
    // Uniform message: never reveal whether the email exists.
    return NextResponse.json(
      { error: "invalid_credentials", message: "Email or password is incorrect." },
      { status: 401 }
    );
  }

  const account = result.account;
  const { token, payload } = createSession({
    role: "member",
    orgId: account.orgId,
    label: account.label,
    email: account.email,
  });
  const res = NextResponse.json({ ok: true, session: payload });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  log.info("signin issued session", { workspace: account.orgId });
  return res;
}
