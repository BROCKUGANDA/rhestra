/**
 * Protocol mutex with pluggable backends (phase-1 multi-instance readiness).
 *
 * The engine mutates a shared state object. JavaScript is single-threaded,
 * but await points let two requests interleave read-modify-write sequences.
 * Every mutating route wraps its work in this lock, which serializes them in
 * arrival order - the same guarantee a validator's UTxO consumption provides
 * on chain.
 *
 * Backends (selected in config.ts, default memory):
 * - MemoryProtocolLock: the original in-process FIFO queue + owner token.
 * - RedisProtocolLock: SET NX PX with a random owner token; release compares
 *   the token (Lua script, or GET+DEL fallback) so a holder can never release
 *   someone else's lock. TTL bounds a crashed holder; acquire retries are
 *   bounded. On Redis connection errors it fails soft to an injected memory
 *   lock (logged, throttled) rather than crashing the request. NOTE: during a
 *   Redis outage the fallback only serializes within this process — real
 *   cross-instance exclusion requires a healthy Redis (see
 *   MIGRATION-POSTGRES-REDIS.md).
 */
import { config } from "./config";
import { logger } from "./logger";
import { createThrottledWarner, errText } from "./failsoft";
import { getRedisClient, type RedisClientLike } from "./redis-client";

const log = logger("lock");
const warnOnce = createThrottledWarner("lock");

export type Release = () => void;

export interface LockHandle {
  token: string;
  release(): Promise<void>;
}

export interface ProtocolLock {
  acquire(opts?: { ttlMs?: number; timeoutMs?: number }): Promise<LockHandle>;
  /** Release only if `token` owns the lock; otherwise a no-op (returns false). */
  release(token: string): Promise<boolean>;
}

export class LockTimeoutError extends Error {
  constructor(message = "protocol lock acquire timed out") {
    super(message);
    this.name = "LockTimeoutError";
  }
}

function newToken(): string {
  return globalThis.crypto.randomUUID();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** In-process FIFO mutex with owner-token release (the original behavior). */
export class MemoryProtocolLock implements ProtocolLock {
  private currentToken: string | null = null;
  private queue: Array<{ token: string; grant: () => void }> = [];

  private handleFor(token: string): LockHandle {
    let released = false;
    return {
      token,
      release: async () => {
        // A second release() must be a no-op: handing the lock on again
        // would let the next waiter proceed while this holder believes it
        // still owns the critical section.
        if (released) return;
        released = true;
        await this.release(token);
      },
    };
  }

  private callbackFor(token: string): Release {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      void this.release(token);
    };
  }

  acquire(opts?: { ttlMs?: number; timeoutMs?: number }): Promise<LockHandle> {
    void opts?.ttlMs; // TTL is a Redis concept; the queue has no expiry.
    const token = newToken();
    if (this.currentToken === null) {
      this.currentToken = token;
      return Promise.resolve(this.handleFor(token));
    }
    return new Promise<LockHandle>((resolve, reject) => {
      const waiter = { token, grant: () => resolve(this.handleFor(token)) };
      this.queue.push(waiter);
      if (opts?.timeoutMs !== undefined) {
        setTimeout(() => {
          const idx = this.queue.indexOf(waiter);
          if (idx >= 0) {
            this.queue.splice(idx, 1);
            reject(new LockTimeoutError());
          }
        }, opts.timeoutMs);
      }
    });
  }

  /**
   * Original acquireLock() semantics: the waiter's own promise is resolved
   * directly by release(), with no intermediate await layers (callers/tests
   * rely on resolution within a couple of microtask ticks).
   */
  acquireCallback(): Promise<Release> {
    const token = newToken();
    if (this.currentToken === null) {
      this.currentToken = token;
      return Promise.resolve(this.callbackFor(token));
    }
    return new Promise<Release>((resolve) => {
      this.queue.push({ token, grant: () => resolve(this.callbackFor(token)) });
    });
  }

  async release(token: string): Promise<boolean> {
    if (this.currentToken !== token) return false;
    const next = this.queue.shift();
    if (next) {
      this.currentToken = next.token;
      next.grant();
    } else {
      this.currentToken = null;
    }
    return true;
  }
}

const RELEASE_LUA = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

export interface RedisLockOptions {
  key?: string;
  defaultTtlMs?: number;
  /** Bounded polling while another instance holds the lock. */
  retryDelayMs?: number;
  /** Fail-soft target when Redis errors (connection-level). Default: memory. */
  fallback?: ProtocolLock;
}

/** Cross-instance mutex via Redis SET NX PX + owner-token compare-release. */
export class RedisProtocolLock implements ProtocolLock {
  private readonly key: string;
  private readonly defaultTtlMs: number;
  private readonly retryDelayMs: number;
  private readonly fallback: ProtocolLock;

  constructor(
    private readonly client: RedisClientLike,
    opts: RedisLockOptions = {},
  ) {
    this.key = opts.key ?? "rhestra:protocol-lock";
    this.defaultTtlMs = opts.defaultTtlMs ?? 30_000;
    this.retryDelayMs = opts.retryDelayMs ?? 50;
    this.fallback = opts.fallback ?? new MemoryProtocolLock();
  }

  private handleFor(token: string): LockHandle {
    let released = false;
    return {
      token,
      release: async () => {
        if (released) return;
        released = true;
        await this.release(token);
      },
    };
  }

  async acquire(opts?: { ttlMs?: number; timeoutMs?: number }): Promise<LockHandle> {
    const ttlMs = opts?.ttlMs ?? this.defaultTtlMs;
    const timeoutMs = opts?.timeoutMs ?? 5_000;
    const token = newToken();
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      try {
        const res = await this.client.set(this.key, token, "PX", ttlMs, "NX");
        if (res === "OK") return this.handleFor(token);
      } catch (err) {
        // Connection errors fail soft to the in-process lock; a lock held by
        // another instance is NOT an error and never reaches this branch.
        warnOnce("acquire-failed", "redis lock acquire failed; falling back to memory lock", {
          error: errText(err),
        });
        return this.fallback.acquire(opts);
      }
      if (Date.now() >= deadline) {
        throw new LockTimeoutError(
          `protocol lock not acquired within ${timeoutMs}ms (held by another instance?)`,
        );
      }
      await sleep(this.retryDelayMs);
    }
  }

  async release(token: string): Promise<boolean> {
    try {
      if (typeof this.client.eval === "function") {
        const res = await this.client.eval(RELEASE_LUA, 1, this.key, token);
        if (Number(res) === 1) return true;
      } else {
        const current = await this.client.get(this.key);
        if (current === token) {
          await this.client.del(this.key);
          return true;
        }
        return false;
      }
    } catch (err) {
      warnOnce("release-failed", "redis lock release failed; lock will expire by TTL", {
        error: errText(err),
      });
      return false;
    }
    // Token mismatch in Redis: the token may belong to the memory fallback
    // (acquired during an outage), so offer it there before giving up.
    return this.fallback.release(token);
  }
}

// --- Selection (config-driven, cached per backend+URL signature) ---

const memoryLock = new MemoryProtocolLock();
let cached: { sig: string; promise: Promise<ProtocolLock> } | null = null;

export function resolveProtocolLock(): Promise<ProtocolLock> {
  const sig = `${config.lockBackend}|${config.redisUrl ?? ""}`;
  if (cached?.sig === sig) return cached.promise;
  const promise = (async (): Promise<ProtocolLock> => {
    if (config.lockBackend === "redis" && config.redisUrl) {
      const client = await getRedisClient(config.redisUrl);
      if (client) {
        log.info("protocol lock backend: redis", { key: "rhestra:protocol-lock" });
        return new RedisProtocolLock(client, { fallback: memoryLock });
      }
      warnOnce("client-unavailable", "redis lock unavailable; using memory lock");
    }
    return memoryLock;
  })();
  cached = { sig, promise };
  return promise;
}

/**
 * Synchronous memory fast-path: when Redis is not selected, acquire/release
 * must resolve with the same microtask timing as the original queue
 * implementation (existing tests/routes rely on a queued waiter's promise
 * resolving within a couple of ticks of release()).
 */
function memoryLockIfSelected(): MemoryProtocolLock | null {
  return config.lockBackend === "redis" && config.redisUrl ? null : memoryLock;
}

/** Backward-compatible API: idempotent sync release callback. */
export function acquireLock(): Promise<Release> {
  const mem = memoryLockIfSelected();
  if (mem) return mem.acquireCallback();
  return resolveProtocolLock().then(async (lock) => {
    const handle = await lock.acquire();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      void handle.release();
    };
  });
}

export async function withProtocolLock<T>(fn: () => Promise<T> | T): Promise<T> {
  const lock: ProtocolLock = memoryLockIfSelected() ?? (await resolveProtocolLock());
  const handle = await lock.acquire();
  try {
    return await fn();
  } finally {
    await handle.release();
  }
}
