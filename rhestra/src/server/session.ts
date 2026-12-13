import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { config } from "./config";

/**
 * Signed session cookies.
 *
 * The cookie carries a compact JSON payload plus an HMAC-SHA256 signature.
 * HttpOnly + SameSite=Lax + (Secure in production) + 8h expiry. Roles are
 * part of the signed payload, so the client cannot escalate by editing it.
 * Verification is constant-time.
 */

export const SESSION_COOKIE = "rhestra_session";
export const SESSION_TTL_SECONDS = 8 * 60 * 60;

import type { Role } from "@/lib/protocol/rbac";

export type { Role };

export interface SessionPayload {
  sid: string;
  role: Role;
  orgId?: string;
  providerId: string;
  label: string;
  email?: string;
  iat: number;
  exp: number;
}

export const VISITOR_SESSION: SessionPayload = {
  sid: "visitor",
  role: "visitor",
  providerId: "p_demo",
  label: "Visitor",
  iat: 0,
  exp: 0,
};

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function hmac(data: string): string {
  return createHmac("sha256", config.sessionSecret).update(data).digest("base64url");
}

export function signSession(payload: SessionPayload): string {
  const body = b64url(JSON.stringify(payload));
  return `${body}.${hmac(body)}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token) return null;
  const idx = token.lastIndexOf(".");
  if (idx <= 0) return null;
  const body = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expected = hmac(body);
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    if (!payload || typeof payload.exp !== "number") return null;
    if (typeof payload.iat !== "number" || payload.iat > payload.exp) return null;
    if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
    if (!["visitor", "member", "oracle", "arbitrator", "governance"].includes(payload.role)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function createSession(opts: {
  role: Role;
  label: string;
  orgId?: string;
  email?: string;
  providerId?: string;
}): { token: string; payload: SessionPayload } {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    sid: randomUUID(),
    role: opts.role,
    // The workspace is carried for every authenticated role: operator
    // roles (oracle/arbitrator/governance) also act on behalf of an org,
    // and dropping it would break org-scoped reads and email routing.
    orgId: opts.role === "visitor" ? undefined : opts.orgId ?? "org_kilifi",
    providerId: opts.providerId ?? "p_demo",
    label: opts.label.slice(0, 80),
    email: opts.email?.slice(0, 120),
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  };
  return { token: signSession(payload), payload };
}

/** Read from a NextRequest (route handlers, middleware-safe). */
export function readSessionFromRequest(req: NextRequest): SessionPayload | null {
  return verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value);
}

/** Read from the cookie store (server components). */
export async function readSessionFromCookies(): Promise<SessionPayload | null> {
  try {
    const store = await cookies();
    return verifySessionToken(store.get(SESSION_COOKIE)?.value);
  } catch {
    return null;
  }
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: config.isProduction,
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  };
}
