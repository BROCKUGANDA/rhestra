import { logger } from "./logger";

/** Throttled warn for fail-soft fallbacks: at most once per key per 60s. */
export function createThrottledWarner(scope: string, throttleMs = 60_000) {
  const log = logger(scope);
  const lastAt = new Map<string, number>();
  return (key: string, message: string, meta?: Record<string, unknown>): void => {
    const now = Date.now();
    if (now - (lastAt.get(key) ?? 0) < throttleMs) return;
    lastAt.set(key, now);
    log.warn(message, meta);
  };
}

export function errText(err: unknown): string {
  return String(err).slice(0, 200);
}
