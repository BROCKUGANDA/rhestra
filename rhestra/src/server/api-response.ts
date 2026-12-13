import { NextResponse } from "next/server";
import { ERROR_CODES, errorStatus, type ApiErrorBody, type ErrorCode } from "@/lib/protocol/errors";

/**
 * One way to emit an API error: the body is always `{ error, message }`
 * with `error` from the shared catalog (lib/protocol/errors.ts) and the
 * HTTP status derived from the catalog unless a caller overrides it.
 */
export function apiError(
  code: ErrorCode,
  detail?: string,
  opts: { status?: number; headers?: Record<string, string>; extra?: Record<string, unknown> } = {}
): NextResponse {
  // Always ship a human message: the specific detail when the route has
  // one, else the catalog default - so every consumer can show it verbatim.
  const body: ApiErrorBody = {
    error: code,
    message: detail?.trim() || ERROR_CODES[code].message,
    ...opts.extra,
  };
  return NextResponse.json(body, { status: opts.status ?? errorStatus(code), headers: opts.headers });
}

/** Rate-limit response with a Retry-After header (and retryAfterSeconds in the body). */
export function rateLimitedError(code: "rate_limited" | "locked", retryAfterSeconds?: number, detail?: string): NextResponse {
  return apiError(code, detail, {
    ...(retryAfterSeconds
      ? { headers: { "Retry-After": String(retryAfterSeconds) }, extra: { retryAfterSeconds } }
      : {}),
  });
}
