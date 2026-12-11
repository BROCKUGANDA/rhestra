import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/server/rate-limit";
import { logger } from "@/server/logger";
import { createAccount } from "@/server/accounts";
import { SESSION_COOKIE, createSession, sessionCookieOptions } from "@/server/session";

export const dynamic = "force-dynamic";

const log = logger("auth:signup");

const bodySchema = z.object({
  email: z.string().email().max(120),
  password: z
    .string()
    .min(10, "Use at least 10 characters.")
    .max(128)
    .refine((v) => /[A-Za-z]/.test(v) && /[0-9]/.test(v), {
      message: "Include at least one letter and one digit.",
    }),
  label: z.string().trim().min(1).max(40).optional(),
  orgId: z.string().regex(/^org_[a-z0-9]+$/),
});

export async function POST(req: Request) {
  const rl = rateLimit(`signup:${clientIp(req)}`, { limit: 6, windowMs: 60_000 });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: "Too many attempts. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", message: parsed.error.issues[0]?.message ?? "Invalid sign-up request." },
      { status: 400 }
    );
  }

  const result = await createAccount(parsed.data);
  if (!result.ok) {
    const message =
      result.code === "email_taken"
        ? "An account with this email already exists. Sign in instead."
        : "Unknown workspace. Choose a workspace from the list.";
    return NextResponse.json({ error: result.code, message }, { status: result.code === "email_taken" ? 409 : 400 });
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
  log.info("signup issued session", { workspace: account.orgId });
  return res;
}
