/**
 * Idempotency support for mutating endpoints.
 *
 * Clients send an `x-idempotency-key` header. The first execution's response
 * body is cached for the TTL; retries with the same key receive the recorded
 * response instead of executing twice - the standard defense against
 * double-submitted funding or settlement transactions.
 *
 * The digest binds the key to the endpoint (method + path, so a commitment
 * action key cannot replay against a different commitment or route) and to
 * the caller's session cookie (a cached success is never served to a
 * different or unauthenticated caller).
 *
 * Concurrency: route handlers check the cache, then execute under the
 * protocol lock, then record the response. Two concurrent duplicates would
 * both miss the cache before either records, and both execute. To close
 * that check-then-act race here — the one place every handler funnels
 * through — a cache miss CLAIMS the digest as in-flight; a concurrent
 * duplicate receives a 409 instead of executing, and a retry after
 * completion replays the recorded response. Claims left behind by paths
 * that never record a response expire after PENDING_TTL_MS.
 */
import { createHash } from "crypto";

const TTL_MS = 10 * 60 * 1000;
const PENDING_TTL_MS = 120_000;

interface Record_ {
  status: number;
  body: string;
  createdAt: number;
}

const records = new Map<string, Record_>();
const pending = new Map<string, number>();

function sweep(): void {
  const now = Date.now();
  for (const [k, v] of records) {
    if (now - v.createdAt > TTL_MS) records.delete(k);
  }
  for (const [k, claimedAt] of pending) {
    if (now - claimedAt > PENDING_TTL_MS) pending.delete(k);
  }
}

export function idempotencyKeyOf(req: Request, body: unknown): string | null {
  const key = req.headers.get("x-idempotency-key");
  if (!key || key.length < 8 || key.length > 128) return null;
  let path = "";
  try {
    path = req.url ? new URL(req.url).pathname : "";
  } catch {
    path = req.url ?? "";
  }
  const cookie = req.headers.get("cookie") ?? "";
  const digest = createHash("sha256")
    .update(`${req.method} ${path}\n${cookie}\n${key}:${JSON.stringify(body ?? null)}`)
    .digest("hex");
  return digest;
}

export function findIdempotent(digest: string | null): { status: number; body: string } | null {
  if (!digest) return null;
  sweep();
  const hit = records.get(digest);
  if (hit) return { status: hit.status, body: hit.body };
  if (pending.has(digest)) {
    return {
      status: 409,
      body: JSON.stringify({
        error: "idempotent_in_flight",
        message: "A request with this idempotency key is already in progress. Retry shortly.",
      }),
    };
  }
  pending.set(digest, Date.now());
  return null;
}

export function rememberIdempotent(digest: string | null, status: number, body: string): void {
  if (!digest) return;
  sweep();
  pending.delete(digest);
  records.set(digest, { status, body, createdAt: Date.now() });
  if (records.size > 500) {
    const first = records.keys().next().value;
    if (first) records.delete(first);
  }
}
