import { config } from "./config";

/**
 * Minimal structured logger (server only). Levels keep dev output readable
 * and make production logs parseable; swap the sink for OpenTelemetry in
 * deployment without touching call sites.
 */
type Level = "debug" | "info" | "warn" | "error";

const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold: number = config.isProduction ? LEVELS.info : LEVELS.debug;

function emit(level: Level, scope: string, message: string, meta?: Record<string, unknown>) {
  if (LEVELS[level] < threshold) return;
  const line = {
    ts: new Date().toISOString(),
    level,
    scope,
    message,
    ...(meta ? { meta } : {}),
  };
  const text = JSON.stringify(line);
  if (level === "error") console.error(text);
  else if (level === "warn") console.warn(text);
  else console.log(text);
}

export function logger(scope: string) {
  return {
    debug: (m: string, meta?: Record<string, unknown>) => emit("debug", scope, m, meta),
    info: (m: string, meta?: Record<string, unknown>) => emit("info", scope, m, meta),
    warn: (m: string, meta?: Record<string, unknown>) => emit("warn", scope, m, meta),
    error: (m: string, meta?: Record<string, unknown>) => emit("error", scope, m, meta),
  };
}
