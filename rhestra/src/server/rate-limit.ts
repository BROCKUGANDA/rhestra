/**
 * Sliding-window rate limiter (per IP, per bucket).
 *
 * In-memory by design for this deployment; the interface matches what a
 * Redis-backed limiter would expose, so swapping the store is a one-file
 * change. Sweeping keeps the map bounded.
 */
import { logger } from "./logger";

const log = logger("rate-limit");

const buckets = new Map<string, number[]>();
const lastLoggedAt = new Map<string, number>();
const LOG_THROTTLE_MS = 60_000;

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function rateLimit(
  key: string,
  opts: { limit: number; windowMs: number } = { limit: 120, windowMs: 60_000 }
): RateLimitResult {
  const now = Date.now();
  const arr = (buckets.get(key) ?? []).filter((t) => now - t < opts.windowMs);
  if (arr.length >= opts.limit) {
    const oldest = arr[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((opts.windowMs - (now - oldest)) / 1000));
    buckets.set(key, arr);
    const lastLogged = lastLoggedAt.get(key) ?? 0;
    if (now - lastLogged >= LOG_THROTTLE_MS) {
      lastLoggedAt.set(key, now);
      log.warn("rate limited", { key, count: arr.length });
    }
    return { ok: false, remaining: 0, retryAfterSeconds };
  }
  arr.push(now);
  buckets.set(key, arr);
  if (buckets.size > 2000) {
    // Trim: drop the oldest bucket keys.
    const it = buckets.keys();
    for (let i = 0; i < 200; i += 1) {
      const k = it.next().value;
      if (k === undefined) break;
      buckets.delete(k);
      lastLoggedAt.delete(k);
    }
  }
  return { ok: true, remaining: opts.limit - arr.length, retryAfterSeconds: 0 };
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    // Proxy chains (Cloudflare -> nginx -> Caddy) APPEND the address each
    // hop actually observed. The first entry is whatever the client sent
    // and is freely spoofable to rotate rate-limit buckets; the last entry
    // is the one appended by the nearest trusted proxy.
    const parts = fwd.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return req.headers.get("x-real-ip") ?? "local";
}
