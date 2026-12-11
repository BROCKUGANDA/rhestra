import { describe, expect, it } from "vitest";

import {
  LockTimeoutError,
  MemoryProtocolLock,
  RedisProtocolLock,
} from "@/server/lock";
import type { RedisClientLike } from "@/server/redis-client";
import {
  MemoryRateLimiterStore,
  RedisRateLimiterStore,
  rateLimitAsync,
  rateLimit,
} from "@/server/rate-limit";
import {
  PgProjectionWriter,
  buildProjection,
  projectStateSnapshot,
  type PgQueryable,
} from "@/server/projection";
import { buildSeed } from "@/server/seed";

/**
 * In-memory fake Redis with a manually advanced clock so TTL/window expiry
 * is deterministic. No live Docker needed (absent on this host); the real
 * clients are exercised only behind these same injected interfaces.
 */
class FakeRedis implements RedisClientLike {
  now = 1_000_000;
  failAll = false;
  private readonly store = new Map<string, { v: string; exp: number }>();

  private prune(key: string): void {
    const e = this.store.get(key);
    if (e && e.exp <= this.now) this.store.delete(key);
  }
  private guard(): void {
    if (this.failAll) throw new Error("fake redis down");
  }

  async set(key: string, value: string, px?: "PX", ttlMs?: number, nx?: "NX") {
    this.guard();
    this.prune(key);
    if (nx === "NX" && this.store.has(key)) return null;
    this.store.set(key, { v: value, exp: px === "PX" && ttlMs ? this.now + ttlMs : Infinity });
    return "OK";
  }
  async get(key: string) {
    this.guard();
    this.prune(key);
    return this.store.get(key)?.v ?? null;
  }
  async del(key: string) {
    this.guard();
    const had = this.store.delete(key);
    return had ? 1 : 0;
  }
  async incr(key: string) {
    this.guard();
    this.prune(key);
    const cur = this.store.get(key);
    const next = (cur ? Number.parseInt(cur.v, 10) || 0 : 0) + 1;
    this.store.set(key, { v: String(next), exp: cur?.exp ?? Infinity });
    return next;
  }
  async pexpire(key: string, ms: number) {
    this.guard();
    this.prune(key);
    const cur = this.store.get(key);
    if (!cur) return 0;
    cur.exp = this.now + ms;
    return 1;
  }
  async pttl(key: string) {
    this.guard();
    this.prune(key);
    const cur = this.store.get(key);
    if (!cur) return -2;
    return cur.exp === Infinity ? -1 : Math.max(0, cur.exp - this.now);
  }
  async eval(_script: string, _numKeys: number, key: string, token: string) {
    this.guard();
    this.prune(key);
    if (this.store.get(key)?.v === token) {
      this.store.delete(key);
      return 1;
    }
    return 0;
  }
}

class RecordingPg implements PgQueryable {
  queries: Array<{ text: string; params?: unknown[] }> = [];
  fail = false;
  async query(text: string, params?: unknown[]) {
    if (this.fail) throw new Error("fake pg down");
    this.queries.push({ text, params });
    return { rows: [] };
  }
}

describe("MemoryProtocolLock", () => {
  it("serializes waiters and hands off in order", async () => {
    const lock = new MemoryProtocolLock();
    const a = await lock.acquire();
    let bAcquired = false;
    const bPromise = lock.acquire().then((h) => {
      bAcquired = true;
      return h;
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(bAcquired).toBe(false);
    await a.release();
    const b = await bPromise;
    expect(bAcquired).toBe(true);
    await b.release();
  });

  it("only the owner token can release", async () => {
    const lock = new MemoryProtocolLock();
    const a = await lock.acquire();
    expect(await lock.release("not-the-owner")).toBe(false);
    // Still held: a second acquire with a short timeout must fail.
    await expect(lock.acquire({ timeoutMs: 20 })).rejects.toBeInstanceOf(LockTimeoutError);
    expect(await lock.release(a.token)).toBe(true);
    const b = await lock.acquire();
    await b.release();
  });
});

describe("RedisProtocolLock (fake client)", () => {
  it("mutual exclusion across two lock instances sharing one Redis", async () => {
    const redis = new FakeRedis();
    const one = new RedisProtocolLock(redis, { retryDelayMs: 5 });
    const two = new RedisProtocolLock(redis, { retryDelayMs: 5 });
    const a = await one.acquire();
    await expect(two.acquire({ timeoutMs: 30 })).rejects.toBeInstanceOf(LockTimeoutError);
    await a.release();
    const b = await two.acquire({ timeoutMs: 200 });
    await b.release();
  });

  it("non-owner release does not delete the lock (Lua token check)", async () => {
    const redis = new FakeRedis();
    const lock = new RedisProtocolLock(redis, { retryDelayMs: 5 });
    const a = await lock.acquire();
    expect(await lock.release("someone-else")).toBe(false);
    expect(await redis.get("rhestra:protocol-lock")).toBe(a.token);
    // Owner release works and is idempotent via the handle.
    await a.release();
    await a.release();
    expect(await redis.get("rhestra:protocol-lock")).toBeNull();
  });

  it("GET+DEL fallback path also enforces the owner token", async () => {
    const redis = new FakeRedis();
    const noEval = { ...redis, eval: undefined } as unknown as RedisClientLike;
    // Bind methods so destructuring above keeps the fake's state.
    const bound: RedisClientLike = {
      set: (...args) => redis.set(...args),
      get: (...args) => redis.get(...args),
      del: (...args) => redis.del(...args),
      incr: (...args) => redis.incr(...args),
      pexpire: (...args) => redis.pexpire(...args),
      pttl: (...args) => redis.pttl(...args),
    };
    void noEval;
    const lock = new RedisProtocolLock(bound, { retryDelayMs: 5 });
    const a = await lock.acquire();
    expect(await lock.release("wrong")).toBe(false);
    await a.release();
    expect(await redis.get("rhestra:protocol-lock")).toBeNull();
  });

  it("TTL expires a crashed holder so the next instance can acquire", async () => {
    const redis = new FakeRedis();
    const one = new RedisProtocolLock(redis, { retryDelayMs: 5 });
    const two = new RedisProtocolLock(redis, { retryDelayMs: 5 });
    await one.acquire({ ttlMs: 100 }); // never released (crash simulation)
    await expect(two.acquire({ timeoutMs: 30 })).rejects.toBeInstanceOf(LockTimeoutError);
    redis.now += 101; // advance past PX expiry
    const b = await two.acquire({ timeoutMs: 200 });
    await b.release();
  });

  it("fails soft to the memory fallback when Redis is down", async () => {
    const redis = new FakeRedis();
    redis.failAll = true;
    const lock = new RedisProtocolLock(redis, { retryDelayMs: 5 });
    const a = await lock.acquire({ timeoutMs: 100 });
    expect(a.token).toBeTruthy();
    await a.release(); // must not throw despite Redis being down
  });
});

describe("MemoryRateLimiterStore (fixed window)", () => {
  it("counts to the limit, blocks, and resets after the window", async () => {
    let now = 0;
    const store = new MemoryRateLimiterStore(() => now);
    expect(await store.hit("k", 2, 1000)).toMatchObject({ ok: true, remaining: 1 });
    expect(await store.hit("k", 2, 1000)).toMatchObject({ ok: true, remaining: 0 });
    const blocked = await store.hit("k", 2, 1000);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(1); // 1000ms window max
    now += 1001;
    expect(await store.hit("k", 2, 1000)).toMatchObject({ ok: true, remaining: 1 });
  });

  it("isolates keys", async () => {
    const store = new MemoryRateLimiterStore(() => 0);
    await store.hit("a", 1, 1000);
    expect((await store.hit("a", 1, 1000)).ok).toBe(false);
    expect((await store.hit("b", 1, 1000)).ok).toBe(true);
  });
});

describe("RedisRateLimiterStore (fake client)", () => {
  it("shares fixed-window counting via INCR/PEXPIRE and resets on expiry", async () => {
    const redis = new FakeRedis();
    const store = new RedisRateLimiterStore(redis);
    expect(await store.hit("ip1", 2, 5000)).toMatchObject({ ok: true, remaining: 1 });
    expect(await store.hit("ip1", 2, 5000)).toMatchObject({ ok: true, remaining: 0 });
    const blocked = await store.hit("ip1", 2, 5000);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(5);
    redis.now += 5001; // window expired in Redis
    expect(await store.hit("ip1", 2, 5000)).toMatchObject({ ok: true, remaining: 1 });
  });

  it("fails soft to the injected memory store when Redis throws", async () => {
    const redis = new FakeRedis();
    redis.failAll = true;
    const store = new RedisRateLimiterStore(redis, {
      fallback: new MemoryRateLimiterStore(),
    });
    expect((await store.hit("k", 1, 1000)).ok).toBe(true);
    expect((await store.hit("k", 1, 1000)).ok).toBe(false); // memory fallback counted
  });
});

describe("rateLimitAsync + legacy sync rateLimit", () => {
  it("async memory backend counts (default env)", async () => {
    const key = `test-async-${Date.now()}`;
    expect((await rateLimitAsync(key, { limit: 1, windowMs: 60_000 })).ok).toBe(true);
    expect((await rateLimitAsync(key, { limit: 1, windowMs: 60_000 })).ok).toBe(false);
  });

  it("legacy synchronous sliding limiter still works unchanged", () => {
    const key = `test-sync-${Date.now()}`;
    expect(rateLimit(key, { limit: 1, windowMs: 60_000 }).ok).toBe(true);
    expect(rateLimit(key, { limit: 1, windowMs: 60_000 }).ok).toBe(false);
  });
});

describe("Postgres projection (fake pg client)", () => {
  const state = buildSeed();

  it("buildProjection derives snapshot + per-commitment rows", () => {
    const p = buildProjection(state, 42);
    expect(p.id).toBe("latest");
    expect(p.version).toBe(42);
    expect(p.payload).toBe(state);
    expect(p.commitments).toHaveLength(state.commitments.length);
    expect(p.commitments[0]).toMatchObject({
      commitmentId: state.commitments[0].id,
      status: state.commitments[0].status,
    });
  });

  it("writeSnapshot upserts latest snapshot then each commitment", async () => {
    const pg = new RecordingPg();
    const writer = new PgProjectionWriter(pg);
    const res = await writer.writeSnapshot(state, 99);
    expect(res).toEqual({ ok: true });
    const writes = pg.queries.filter((q) => q.text.startsWith("INSERT"));
    expect(writes[0].text).toContain("state_snapshots");
    expect(writes[0].params?.[0]).toBe("latest");
    expect(writes[0].params?.[1]).toBe(99);
    expect(JSON.parse(String(writes[0].params?.[2]))).toMatchObject({ commitments: expect.any(Array) });
    expect(writes.length).toBe(1 + state.commitments.length);
    expect(writes[1].text).toContain("commitments_projection");
    expect(writes[1].params?.[0]).toBe(state.commitments[0].id);
    // DDL ensured exactly once, on first write.
    await writer.writeSnapshot(state, 100);
    const ddls = pg.queries.filter((q) => q.text.startsWith("CREATE TABLE"));
    expect(ddls).toHaveLength(2);
  });

  it("failure isolation: a rejecting pg client never throws", async () => {
    const pg = new RecordingPg();
    pg.fail = true;
    const writer = new PgProjectionWriter(pg);
    const res = await writer.writeSnapshot(state, 1);
    expect(res.ok).toBe(false);
    expect(res.error).toContain("fake pg down");
  });

  it("projectStateSnapshot is a no-op skip without DATABASE_URL (default env)", async () => {
    const res = await projectStateSnapshot(state, 1);
    expect(res.ok).toBe(false);
    expect(res.skipped).toContain("DATABASE_URL");
  });
});
