import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/server/rate-limit";
import { logger } from "@/server/logger";
import { createAccount } from "@/server/accounts";
import { SESSION_COOKIE, createSession, sessionCookieOptions } from "@/server/session";
import { getState, persist } from "@/server/store";
import { workspaceIdFromName } from "@/lib/protocol/workspaces";
import { welcomeEmail } from "@/server/email";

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
  // Workspace: an existing/seeded id joins it; any other format-valid
  // `org_...` id (or a workspace name, slugified server-side) CREATES a
  // new workspace owned by this account. No predetermined list.
  orgId: z
    .string()
    .trim()
    .regex(/^org_[a-z0-9][a-z0-9_]{1,38}$/, "Workspace ID must look like org_acme (lowercase letters, numbers, underscores).")
    .optional(),
  workspaceName: z.string().trim().min(2).max(60).optional(),
}).refine((v) => Boolean(v.orgId || v.workspaceName), {
  message: "Choose a workspace ID (org_…) or a workspace name to create one.",
  path: ["orgId"],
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

  const orgId = parsed.data.orgId ?? workspaceIdFromName(parsed.data.workspaceName!);
  const result = await createAccount({ ...parsed.data, orgId });
  if (!result.ok) {
    const message =
      result.code === "email_taken"
        ? "An account with this email already exists. Sign in instead."
        : "Workspace ID must look like org_acme (lowercase letters, numbers, underscores).";
    return NextResponse.json({ error: result.code, message }, { status: result.code === "email_taken" ? 409 : 400 });
  }

  const account = result.account;

  // Provision the workspace on first signup (seeded workspaces already
  // exist in state; a new id gets a fresh org owned by this account).
  const state = getState();
  if (!state.organizations.some((o) => o.id === orgId)) {
    const displayName =
      parsed.data.workspaceName?.trim() ||
      orgId.replace(/^org_/, "").split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
    state.organizations.push({
      id: orgId,
      name: displayName,
      kind: "smb",
      address: `addr_test1qz${orgId.replace(/^org_/, "").slice(0, 6)}7ucm5e2g8v3k9m4p`,
      treasuryLovelace: 0,
      treasuryTusdm: 0,
      collateralCommitted: 0,
      createdAt: Date.now(),
    });
    persist();
    log.info("workspace created at signup", { workspace: orgId });
  }
  const { token, payload } = createSession({
    role: "member",
    orgId: account.orgId,
    label: account.label,
    email: account.email,
  });
  const res = NextResponse.json({ ok: true, session: payload });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  log.info("signup issued session", { workspace: account.orgId });
  void welcomeEmail(account.email, account.orgId, parsed.data.workspaceName).catch(() => {});
  return res;
}
