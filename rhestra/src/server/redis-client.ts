import { logger } from "./logger";
import { createThrottledWarner, errText } from "./failsoft";

const log = logger("redis");
const warnOnce = createThrottledWarner("redis");

/**
 * Minimal Redis surface the migration adapters need. ioredis satisfies it
 * structurally; tests inject a fake with the same shape (constructor
 * injection, like the existing Koios reader pattern).
 */
export interface RedisClientLike {
  set(key: string, value: string, px?: "PX", ttlMs?: number, nx?: "NX"): Promise<string | null>;
  get(key: string): Promise<string | null>;
  del(key: string): Promise<number>;
  incr(key: string): Promise<number>;
  pexpire(key: string, ms: number): Promise<number>;
  pttl(key: string): Promise<number>;
  eval?(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>;
}

const clients = new Map<string, Promise<RedisClientLike | null>>();

/**
 * Lazily create (and cache) a real ioredis client for `url`. Never throws:
 * on import/connect failure it logs a throttled warning and resolves null
 * so callers fall back to the memory adapters. ioredis is imported lazily
 * so the default memory deployment never loads it.
 */
export function getRedisClient(url: string): Promise<RedisClientLike | null> {
  const existing = clients.get(url);
  if (existing) return existing;
  const created = (async (): Promise<RedisClientLike | null> => {
    try {
      const mod: any = await import(/* webpackIgnore: true */ "ioredis");
      const RedisCtor = mod.default ?? mod;
      const client = new RedisCtor(url, {
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        connectTimeout: 2000,
        lazyConnect: false,
      });
      client.on?.("error", (err: unknown) => {
        warnOnce("client-error", "redis client error (falling back where applicable)", {
          error: errText(err),
        });
      });
      return client as RedisClientLike;
    } catch (err) {
      warnOnce("create-failed", "redis client unavailable; using memory backends", {
        error: errText(err),
      });
      return null;
    }
  })();
  clients.set(url, created);
  return created;
}

/** Test/ops hook: drop cached clients (does not close them). */
export function resetRedisClients(): void {
  clients.clear();
  log.debug("redis client cache cleared");
}
