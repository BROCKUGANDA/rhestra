-- RHESTRA Postgres projection schema (phase-1, write-only).
-- Apply manually with: psql "$DATABASE_URL" -f sql/projections.sql
-- The app also applies these statements idempotently on first projection
-- write (CREATE TABLE IF NOT EXISTS), so this file is the canonical,
-- reviewable copy. JSON state file remains the authoritative store;
-- Postgres is a downstream projection only (no app reads yet).

CREATE TABLE IF NOT EXISTS state_snapshots (
  id TEXT PRIMARY KEY,
  version BIGINT NOT NULL,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS commitments_projection (
  commitment_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
