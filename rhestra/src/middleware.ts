import { NextRequest, NextResponse } from "next/server";
import { config as appConfig } from "@/server/config";
import { clientIp, rateLimit } from "@/server/rate-limit";
import { logger } from "@/server/logger";
import { SESSION_COOKIE } from "@/server/session";
import { isAdminApiPath, isAdminPagePath, isVisitorSession, verifySessionTokenEdge } from "@/server/session-edge";
import { ERROR_CODES } from "@/lib/protocol/errors";

/**
 * Edge middleware:
 *  1. Security headers on every response, including a strict CSP with a
 *     per-request nonce in production (Next applies the nonce to its own
 *     scripts automatically). Development gets an HMR-compatible CSP.
 *  2. Same-origin enforcement for mutating API requests (CSRF defense that
 *     complements SameSite=Lax cookies).
 *  3. Per-IP sliding-window rate limiting for API traffic.
 */

const log = logger("middleware");

function securityHeaders(nonce: string | undefined, isProd: boolean): Record<string, string> {
  const csp = isProd
    ? [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "worker-src 'self' blob:",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
        "upgrade-insecure-requests",
      ].join("; ")
    : [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self' ws: wss:",
        "worker-src 'self' blob:",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
      ].join("; ");

  return {
    "Content-Security-Policy": csp,
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(self)",
    "Cross-Origin-Opener-Policy": "same-origin",
    ...(isProd ? { "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload" } : {}),
  };
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // --- Visitor admin-path gate (UX/early exit; routes still enforce
  // capabilities server-side). Visitor = no signed session or role visitor.
  const needsAdmin =
    isAdminPagePath(pathname) || isAdminApiPath(pathname, req.method);
  if (needsAdmin) {
    const session = await verifySessionTokenEdge(
      req.cookies.get(SESSION_COOKIE)?.value,
      appConfig.sessionSecret
    );
    if (isVisitorSession(session)) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json(
          {
            error: "unauthorized",
            message:
              "Visitors cannot access administrator paths. Sign in with a member or operator account.",
          },
          { status: 401 }
        );
      }
      // Pages: send the visitor to sign in, remembering where they were
      // so the auth screen can return them there (?next=).
      const signin = req.nextUrl.clone();
      signin.pathname = "/signin";
      signin.search = `next=${encodeURIComponent(pathname)}`;
      return NextResponse.redirect(signin);
    }
  }
  const isProd = appConfig.isProduction;
  const nonce = crypto.randomUUID().replace(/-/g, "");

  // --- API protection -----------------------------------------------------
  if (pathname.startsWith("/api/")) {
    const mutating = !["GET", "HEAD", "OPTIONS"].includes(req.method);

    if (mutating) {
      // Same-origin check: browsers attach Origin on cross-site POSTs; plain
      // API clients (no Origin header) are not blocked by this rule.
      const origin = req.headers.get("origin");
      if (origin) {
        try {
          const o = new URL(origin);
          const host = req.headers.get("host") ?? "";
          if (o.host !== host) {
            log.warn("blocked cross-origin mutation", { origin, host });
            return NextResponse.json(
              { error: "cross_origin_blocked", message: ERROR_CODES.cross_origin_blocked.message },
              { status: ERROR_CODES.cross_origin_blocked.status }
            );
          }
        } catch {
          return NextResponse.json(
            { error: "bad_origin", message: ERROR_CODES.bad_origin.message },
            { status: ERROR_CODES.bad_origin.status }
          );
        }
      }

      const rl = rateLimit(`mut:${clientIp(req)}`, { limit: 120, windowMs: 60_000 });
      if (!rl.ok) {
        return NextResponse.json(
          { error: "rate_limited", message: ERROR_CODES.rate_limited.message },
          { status: ERROR_CODES.rate_limited.status, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
        );
      }
    }
  }

  const res = NextResponse.next();
  const headers = securityHeaders(nonce, isProd);
  for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
  if (isProd) res.headers.set("x-nonce", nonce);
  return res;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon|icon-|apple-touch-icon|robots.txt|sitemap.xml|manifest.webmanifest|og.png).*)",
  ],
};
