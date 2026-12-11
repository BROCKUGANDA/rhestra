/**
 * Rate limiting (per IP, per bucket) — two layers, honestly labelled:
 *
 * 1. `rateLimit()` (legacy, synchronous): in-process sliding window. This is
 *    what existing route/middleware callers use; it is unchanged and remains
 *    the default for every deployment.
 * 2. `RateLimiterStore` / `rateLimitAsync()` (phase-1): fixed-window counters
 *    behind an async interface, with a Redis adapter (INCR + PEXPIRE) for
 *    cross-instance counting. The sync call sites cannot await Redis, so
 *    they keep using layer 1 until routes adopt the async API — selecting
 *    RHESTRA_RATELIMIT_BACKEND=redis does NOT silently change sync callers
 *    (a throttled warning says so). Fixed-window semantics differ from the
 *    sliding window at window boundaries (a burst can straddle two windows);
 *    see MIGRATION-POSTGRES-REDIS.md.
 *
 * Sweeping keeps the in-memory maps bounded.
 */
import { logger } from "./logger";
import { config } from "./config";
import { createThrottledWarner, errText } from "./failsoft";
import { getRedisClient, type RedisClientLike } from "./redis-client";

const log = logger("rate-limit");
const warnOnce = createThrottledWarner("rate-limit");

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
  if (config.ratelimitBackend === "redis") {
    // Honest notice, throttled: the synchronous path stays in-process.
    warnOnce(
      "redis-sync-path",
      "RHESTRA_RATELIMIT_BACKEND=redis but sync rateLimit() is in-process; use rateLimitAsync() for shared Redis counting",
      { key },
    );
  }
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

// --- Async fixed-window stores (phase-1) ---

export interface RateLimiterStore {
  hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult>;
}

/** In-process fixed-window counter. Window anchors at the first hit. */
export class MemoryRateLimiterStore implements RateLimiterStore {
  private readonly counters = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly nowFn: () => number = Date.now) {}

  async hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const now = this.nowFn();
    let entry = this.counters.get(key);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      this.counters.set(key, entry);
      if (this.counters.size > 2000) {
        for (const [k, v] of this.counters) {
          if (v.resetAt <= now) this.counters.delete(k);
        }
      }
    }
    if (entry.count >= limit) {
      return {
        ok: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
      };
    }
    entry.count += 1;
    return { ok: true, remaining: limit - entry.count, retryAfterSeconds: 0 };
  }
}

/**
 * Shared fixed-window counter via Redis INCR + PEXPIRE. On any Redis error
 * it fails soft to the injected fallback store (default: a memory store)
 * and logs a throttled warning — requests are never crashed by Redis.
 */
export class RedisRateLimiterStore implements RateLimiterStore {
  constructor(
    private readonly client: RedisClientLike,
    private readonly opts: {
      prefix?: string;
      fallback?: RateLimiterStore;
    } = {},
  ) {}

  private fallback(): RateLimiterStore {
    return (this.opts.fallback ??= new MemoryRateLimiterStore());
  }

  async hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const redisKey = `${this.opts.prefix ?? "rhestra:rl:"}${key}`;
    try {
      const count = await this.client.incr(redisKey);
      if (count === 1) await this.client.pexpire(redisKey, windowMs);
      if (count > limit) {
        const ttl = await this.client.pttl(redisKey);
        return {
          ok: false,
          remaining: 0,
          retryAfterSeconds:
            ttl > 0 ? Math.ceil(ttl / 1000) : Math.max(1, Math.ceil(windowMs / 1000)),
        };
      }
      return { ok: true, remaining: limit - count, retryAfterSeconds: 0 };
    } catch (err) {
      warnOnce("redis-hit-failed", "redis rate-limit hit failed; falling back to memory store", {
        key,
        error: errText(err),
      });
      return this.fallback().hit(key, limit, windowMs);
    }
  }
}

// --- Selection (config-driven, cached per backend+URL signature) ---

const memoryStore = new MemoryRateLimiterStore();
let cachedStore: { sig: string; promise: Promise<RateLimiterStore> } | null = null;

export function resolveRateLimiterStore(): Promise<RateLimiterStore> {
  const sig = `${config.ratelimitBackend}|${config.redisUrl ?? ""}`;
  if (cachedStore?.sig === sig) return cachedStore.promise;
  const promise = (async (): Promise<RateLimiterStore> => {
    if (config.ratelimitBackend === "redis" && config.redisUrl) {
      const client = await getRedisClient(config.redisUrl);
      if (client) {
        log.info("rate-limit backend: redis (async store)");
        return new RedisRateLimiterStore(client, { fallback: memoryStore });
      }
      warnOnce("client-unavailable", "redis rate-limit unavailable; using memory store");
    }
    return memoryStore;
  })();
  cachedStore = { sig, promise };
  return promise;
}

/** Async fixed-window rate limit honoring RHESTRA_RATELIMIT_BACKEND. */
export async function rateLimitAsync(
  key: string,
  opts: { limit: number; windowMs: number } = { limit: 120, windowMs: 60_000 },
): Promise<RateLimitResult> {
  const store = await resolveRateLimiterStore();
  return store.hit(key, opts.limit, opts.windowMs);
}
