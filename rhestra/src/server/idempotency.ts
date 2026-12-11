/**
 * Idempotency support for mutating endpoints.
 *
 * Clients send an `x-idempotency-key` header. The first execution's response
 * body is cached for the TTL; retries with the same key receive the recorded
 * response instead of executing twice - the standard defense against
 * double-submitted funding or settlement transactions.
 */
import { createHash } from "crypto";

const TTL_MS = 10 * 60 * 1000;

interface Record_ {
  status: number;
  body: string;
  createdAt: number;
}

const records = new Map<string, Record_>();

function sweep(): void {
  const now = Date.now();
  for (const [k, v] of records) {
    if (now - v.createdAt > TTL_MS) records.delete(k);
  }
}

export function idempotencyKeyOf(req: Request, body: unknown): string | null {
  const key = req.headers.get("x-idempotency-key");
  if (!key || key.length < 8 || key.length > 128) return null;
  const digest = createHash("sha256")
    .update(`${key}:${JSON.stringify(body ?? null)}`)
    .digest("hex");
  return digest;
}

export function findIdempotent(digest: string | null): { status: number; body: string } | null {
  if (!digest) return null;
  sweep();
  const hit = records.get(digest);
  return hit ? { status: hit.status, body: hit.body } : null;
}

export function rememberIdempotent(digest: string | null, status: number, body: string): void {
  if (!digest) return;
  sweep();
  records.set(digest, { status, body, createdAt: Date.now() });
  if (records.size > 500) {
    const first = records.keys().next().value;
    if (first) records.delete(first);
  }
}
