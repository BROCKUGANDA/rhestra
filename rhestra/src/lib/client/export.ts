/**
 * Pure export builders for treasury CSV and commitment evidence bundles.
 *
 * Everything here is a pure function of data the client already has from
 * the protocol snapshot / commitment-detail API, so it is unit-testable in
 * node without a DOM. The only DOM touchpoint is `downloadTextFile`,
 * which is guarded and never called by tests.
 */
import type { CommitmentDetail } from "@/lib/protocol/api";
import type { Commitment, Organization, Reservation } from "@/lib/protocol/types";

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

/**
 * Escape one CSV cell (RFC 4180): wrap in double quotes when the value
 * contains a comma, quote, or line break, and double embedded quotes.
 * String cells that start with a spreadsheet formula trigger (=, +, -, @)
 * are neutralised with a leading apostrophe so user-controlled titles and
 * labels cannot execute as formulas when the file is opened in Excel /
 * Sheets. Numbers and booleans are emitted bare (never formula-escaped).
 */
export function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  let text = String(value);
  if (FORMULA_PREFIX.test(text.trimStart())) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvRow(cells: unknown[]): string {
  return cells.map(csvEscape).join(",");
}

function iso(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return "";
  return new Date(ms).toISOString();
}

export const TREASURY_CSV_COLUMNS = [
  "record_type",
  "commitment_id",
  "commitment_title",
  "org_id",
  "org_name",
  "commitment_status",
  "asset",
  "target_amount",
  "funded_amount",
  "returned_amount",
  "collateral_posted_amount",
  "collateral_asset",
  "maturity_at",
  "created_at",
  "reservation_id",
  "reservation_status",
  "provider_id",
  "provider_label",
  "pool_id",
  "amount",
  "yield_bps",
  "repaid_amount",
  "yielded_amount",
  "settled_at",
  "lock_until",
] as const;

/**
 * One tidy CSV table: one row per commitment plus one row per reservation
 * (linked to its commitment), so a spreadsheet can filter by record_type.
 * Amounts stay in base units (lovelace / 1e-6 stablecoin) exactly as the
 * API reports them — no display rounding is applied to exported figures.
 * Reservations whose commitment is not in `commitments` are skipped
 * (they do not belong to the exported organization).
 */
export function buildTreasuryCsv(args: {
  org: Pick<Organization, "id" | "name">;
  commitments: Commitment[];
  reservations: Reservation[];
}): string {
  const { org, commitments, reservations } = args;
  const lines: string[] = [csvRow([...TREASURY_CSV_COLUMNS])];

  const byId = new Map(commitments.map((c) => [c.id, c]));
  for (const c of commitments) {
    lines.push(
      csvRow([
        "commitment",
        c.id,
        c.title,
        org.id,
        org.name,
        c.status,
        c.asset,
        c.targetAmount,
        c.fundedAmount,
        c.returnedAmount,
        c.collateral.postedAmount,
        c.collateral.postedAsset,
        iso(c.maturityAt),
        iso(c.createdAt),
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
      ]),
    );
  }

  const scoped = reservations
    .filter((r) => byId.has(r.commitmentId))
    .slice()
    .sort((a, b) => a.commitmentId.localeCompare(b.commitmentId) || a.createdAt - b.createdAt);
  for (const r of scoped) {
    const c = byId.get(r.commitmentId)!;
    lines.push(
      csvRow([
        "reservation",
        c.id,
        c.title,
        org.id,
        org.name,
        c.status,
        c.asset,
        c.targetAmount,
        c.fundedAmount,
        c.returnedAmount,
        c.collateral.postedAmount,
        c.collateral.postedAsset,
        iso(c.maturityAt),
        iso(c.createdAt),
        r.id,
        r.status,
        r.providerId,
        r.providerLabel,
        r.poolId ?? "",
        r.amount,
        r.yieldBps,
        r.repaidAmount ?? "",
        r.yieldedAmount ?? "",
        iso(r.settledAt),
        iso(r.lockUntil),
      ]),
    );
  }

  return `${lines.join("\r\n")}\r\n`;
}

export function treasuryExportFileName(orgId: string, now: Date = new Date()): string {
  return `rhestra-treasury-${orgId}-${now.toISOString().slice(0, 10)}.csv`;
}

/** Export is only meaningful once the org has at least one commitment. */
export function hasTreasuryRows(commitments: Commitment[]): boolean {
  return commitments.length > 0;
}

/* ------------------------------------------------------------------ */
/* Evidence bundle (JSON)                                              */
/* ------------------------------------------------------------------ */

export interface EvidenceBundle {
  schema: "rhestra.evidence-bundle/v1";
  exportedAt: string;
  commitment: Commitment;
  reservations: Reservation[];
  evidence: Commitment["evidence"];
  attestations: Commitment["attestations"];
  /** Server-computed waterfall projections carried by the detail API. */
  waterfallProjection: CommitmentDetail["waterfallPreview"];
  graphNeighbors: Commitment[];
}

/**
 * Bundle everything the commitment-detail API already returned into one
 * downloadable JSON evidence pack. No extra server round-trip: the
 * waterfall projections are the server-computed previews from
 * GET /api/commitments/{id}.
 */
export function buildEvidenceBundle(detail: CommitmentDetail, now: Date = new Date()): EvidenceBundle {
  return {
    schema: "rhestra.evidence-bundle/v1",
    exportedAt: now.toISOString(),
    commitment: detail.commitment,
    reservations: detail.reservations,
    evidence: detail.commitment.evidence,
    attestations: detail.commitment.attestations,
    waterfallProjection: detail.waterfallPreview,
    graphNeighbors: detail.graphNeighbors,
  };
}

export function evidenceBundleFileName(commitmentId: string, now: Date = new Date()): string {
  return `rhestra-evidence-${commitmentId}-${now.toISOString().slice(0, 10)}.json`;
}

/* ------------------------------------------------------------------ */
/* Browser download (DOM-only; guarded for SSR/tests)                  */
/* ------------------------------------------------------------------ */

export function downloadTextFile(fileName: string, content: string, mimeType: string): boolean {
  if (typeof document === "undefined" || typeof URL === "undefined") return false;
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  } finally {
    URL.revokeObjectURL(url);
  }
}
