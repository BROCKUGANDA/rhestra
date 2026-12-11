/**
 * Postgres projection writer — phase-1, WRITE-ONLY.
 *
 * The JSON state file remains the single authoritative store and the only
 * read path. When DATABASE_URL is set, every successful JSON persist also
 * upserts a snapshot (and per-commitment rows) into Postgres so an external
 * reader/indexer can observe state without touching the app. Fire-and-forget:
 * projection failures are logged (throttled) and NEVER block or fail the
 * JSON write path. Reads do NOT come from Postgres yet — read-through is a
 * later migration step (see MIGRATION-POSTGRES-REDIS.md).
 *
 * Schema lives in rhestra/sql/projections.sql; the DDL below mirrors it and
 * is applied idempotently (CREATE TABLE IF NOT EXISTS) on first use.
 */
import { config } from "./config";
import { logger } from "./logger";
import { createThrottledWarner, errText } from "./failsoft";
import type { Commitment } from "@/lib/protocol/types";
import type { SeedState } from "./seed";

const log = logger("projection");
const warnOnce = createThrottledWarner("projection");

export interface PgQueryable {
  query(text: string, params?: unknown[]): Promise<unknown>;
}

export const PROJECTION_DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS state_snapshots (
     id TEXT PRIMARY KEY,
     version BIGINT NOT NULL,
     payload JSONB NOT NULL,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS commitments_projection (
     commitment_id TEXT PRIMARY KEY,
     status TEXT NOT NULL,
     payload JSONB NOT NULL,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
];

const UPSERT_SNAPSHOT = `INSERT INTO state_snapshots (id, version, payload, updated_at)
  VALUES ($1, $2, $3::jsonb, now())
  ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, payload = EXCLUDED.payload, updated_at = now()
  WHERE EXCLUDED.version >= state_snapshots.version`;

const UPSERT_COMMITMENT = `INSERT INTO commitments_projection (commitment_id, status, payload, updated_at)
  VALUES ($1, $2, $3::jsonb, now())
  ON CONFLICT (commitment_id) DO UPDATE SET status = EXCLUDED.status, payload = EXCLUDED.payload, updated_at = now()`;

export interface ProjectionPayload {
  id: string;
  version: number;
  payload: SeedState;
  commitments: Array<{ commitmentId: string; status: string; payload: Commitment }>;
}

/** Pure derivation of the projection rows from a state snapshot. */
export function buildProjection(state: SeedState, version: number): ProjectionPayload {
  return {
    id: "latest",
    version,
    payload: state,
    commitments: (state.commitments ?? []).map((c) => ({
      commitmentId: c.id,
      status: c.status,
      payload: c,
    })),
  };
}

export interface ProjectionResult {
  ok: boolean;
  skipped?: string;
  error?: string;
}

/**
 * Writes snapshots to Postgres through an injected query client (a pg Pool
 * satisfies PgQueryable). `writeSnapshot` never throws: failures resolve to
 * `{ ok: false, error }` so callers can fire-and-forget safely.
 */
export class PgProjectionWriter {
  private ensured = false;

  constructor(private readonly client: PgQueryable) {}

  async writeSnapshot(state: SeedState, version: number): Promise<ProjectionResult> {
    try {
      if (!this.ensured) {
        for (const ddl of PROJECTION_DDL) await this.client.query(ddl);
        this.ensured = true;
      }
      const projection = buildProjection(state, version);
      await this.client.query(UPSERT_SNAPSHOT, [
        projection.id,
        projection.version,
        JSON.stringify(projection.payload),
      ]);
      for (const row of projection.commitments) {
        await this.client.query(UPSERT_COMMITMENT, [
          row.commitmentId,
          row.status,
          JSON.stringify(row.payload),
        ]);
      }
      return { ok: true };
    } catch (err) {
      warnOnce("write-failed", "postgres projection write failed (JSON path unaffected)", {
        error: errText(err),
      });
      return { ok: false, error: errText(err) };
    }
  }
}

// --- Lazy real writer (dynamic `pg` import; never loaded in memory mode) ---

let writerPromise: Promise<PgProjectionWriter | null> | null = null;
let lastConnectFailureAt = 0;
const CONNECT_COOLDOWN_MS = 60_000;

async function getWriter(): Promise<PgProjectionWriter | null> {
  if (writerPromise) return writerPromise;
  writerPromise = (async (): Promise<PgProjectionWriter | null> => {
    try {
      const mod: any = await import(/* webpackIgnore: true */ "pg");
      const Pool = mod.Pool ?? mod.default?.Pool;
      const pool = new Pool({ connectionString: config.databaseUrl });
      pool.on?.("error", (err: unknown) => {
        warnOnce("pool-error", "postgres pool error", { error: errText(err) });
      });
      log.info("postgres projection enabled (write-only; JSON remains authoritative)");
      return new PgProjectionWriter(pool);
    } catch (err) {
      lastConnectFailureAt = Date.now();
      warnOnce("create-failed", "postgres projection unavailable; JSON path unaffected", {
        error: errText(err),
      });
      return null;
    }
  })();
  permanentCatch(writerPromise);
  return writerPromise;
}

function permanentCatch(p: Promise<PgProjectionWriter | null>): void {
  // getWriter already resolves null on failure; this only guards coding errors.
  void p.catch(() => undefined);
}

/**
 * Project the latest state if DATABASE_URL is set. Never throws. Returns a
 * structured result for tests/logging; the store calls the fire-and-forget
 * wrapper below.
 */
export async function projectStateSnapshot(
  state: SeedState,
  version: number = Date.now(),
): Promise<ProjectionResult> {
  if (!config.projectionEnabled) return { ok: false, skipped: "DATABASE_URL not set" };
  if (!writerPromise && Date.now() - lastConnectFailureAt < CONNECT_COOLDOWN_MS && lastConnectFailureAt > 0) {
    return { ok: false, skipped: "postgres connect cooling down after failure" };
  }
  try {
    const writer = await getWriter();
    if (!writer) {
      writerPromise = null; // allow a later retry after the cooldown above
      return { ok: false, skipped: "postgres client unavailable" };
    }
    return await writer.writeSnapshot(state, version);
  } catch (err) {
    warnOnce("project-failed", "postgres projection failed (JSON path unaffected)", {
      error: errText(err),
    });
    return { ok: false, error: errText(err) };
  }
}

/** Fire-and-forget hook for store.persistNow(): cannot throw or block. */
export function projectStateSnapshotFireAndForget(state: SeedState, version?: number): void {
  void projectStateSnapshot(state, version).catch(() => undefined);
}
