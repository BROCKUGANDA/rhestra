/**
 * Edge-safe session verification for middleware (WebCrypto HMAC, no
 * Node-only imports). Middleware is a UX/early-exit gate — route handlers
 * still enforce capabilities server-side via requireCapability.
 */
import type { Role } from "@/lib/protocol/rbac";

export interface EdgeSession {
  role: Role;
  orgId?: string;
  exp: number;
}

const ADMIN_PAGE_PREFIXES = [
  "/console",
  "/treasury",
  "/capital",
  "/billing",
  "/developers",
  "/settlement",
  "/studio",
  "/governance",
] as const;

function hasPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

export function isAdminPagePath(pathname: string): boolean {
  return ADMIN_PAGE_PREFIXES.some((p) => hasPrefix(pathname, p));
}

export function isAdminApiPath(pathname: string, method: string): boolean {
  if (pathname.startsWith("/api/chain/")) return true;
  const mutating = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
  if (!mutating) return false;
  return (
    pathname.startsWith("/api/billing") ||
    pathname.startsWith("/api/governance") ||
    pathname.startsWith("/api/pools")
  );
}

export function isVisitorSession(session: EdgeSession | null): boolean {
  return !session || session.role === "visitor";
}

function b64urlToBytes(input: string): Uint8Array {
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

function bytesToB64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function verifySessionTokenEdge(
  token: string | undefined | null,
  secret: string,
  now: number = Date.now()
): Promise<EdgeSession | null> {
  if (!token) return null;
  const idx = token.lastIndexOf(".");
  if (idx <= 0) return null;
  const body = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
    if (bytesToB64url(new Uint8Array(mac)) !== sig) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(body))) as EdgeSession;
    if (!payload || typeof payload.role !== "string") return null;
    if (typeof payload.exp === "number" && payload.exp > 0 && payload.exp * 1000 < now) return null;
    return payload;
  } catch {
    return null;
  }
}
