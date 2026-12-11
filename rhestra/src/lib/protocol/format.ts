import { ASSETS, type AssetId, type CommitmentStatus, type RiskCategory, RISK_LABEL } from "./types";

/* Number and asset formatting. Integer base units only. */

export function toUnits(amount: number, asset: AssetId): number {
  return Math.round(amount * 10 ** ASSETS[asset].decimals);
}

export function fromUnits(units: number, asset: AssetId): number {
  return units / 10 ** ASSETS[asset].decimals;
}

export function formatAsset(
  units: number,
  asset: AssetId,
  opts: { compact?: boolean; decimals?: number } = {}
): string {
  const spec = ASSETS[asset];
  const value = fromUnits(units, asset);
  if (opts.compact && Math.abs(value) >= 1000) {
    return `${compactNumber(value)} ${spec.symbol}`;
  }
  const d = opts.decimals ?? 2;
  return `${value.toLocaleString("en-US", {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  })} ${spec.symbol}`;
}

export function compactNumber(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return v.toFixed(0);
}

export function formatPct(bps: number, decimals = 2): string {
  return `${(bps / 100).toFixed(decimals)}%`;
}

export function shortHash(hash: string, size = 6): string {
  return `${hash.slice(0, size)}…${hash.slice(-size)}`;
}

/* Time formatting - the protocol presents UTC, as the chain does. */

export function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
}

export function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function timeAgo(ms: number, now = Date.now()): string {
  const diff = now - ms;
  const abs = Math.abs(diff);
  const suffix = diff >= 0 ? "ago" : "from now";
  const mins = Math.round(abs / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ${suffix}`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours}h ${suffix}`;
  const days = Math.round(hours / 24);
  return `${days}d ${suffix}`;
}

export function daysBetween(a: number, b: number): number {
  return Math.round((b - a) / 86_400_000);
}

/* ------------------------------------------------------------------ */
/* Semantic status instruments                                         */
/* ------------------------------------------------------------------ */

export type StatusTone = "mist" | "ion" | "violet" | "glacier" | "solar" | "ember";

export const STATUS_META: Record<
  CommitmentStatus,
  { label: string; tone: StatusTone; note: string }
> = {
  draft: { label: "Draft", tone: "mist", note: "Being configured in Commitment Studio." },
  published: { label: "Published", tone: "ion", note: "Live on the Exchange, awaiting first funding." },
  partially_funded: { label: "Partially funded", tone: "ion", note: "Reserved capital below target." },
  funded: { label: "Funded", tone: "violet", note: "Fully funded; awaiting authorized repayment." },
  expired: { label: "Expired", tone: "solar", note: "Deadline reached without authorized repayment." },
  settling: { label: "Settling", tone: "solar", note: "Waterfall prepared; executing deterministic distribution." },
  settled: { label: "Settled", tone: "glacier", note: "Waterfall executed; capital and fees distributed." },
  disputed: { label: "Disputed", tone: "ember", note: "Dispute raised; withdrawals frozen by the validator." },
  recovery: { label: "Recovery", tone: "ember", note: "Recovery ruling issued; collateral liquidation pending." },
  refunded: { label: "Refunded", tone: "mist", note: "Claims honoured pro rata; commitment closed." },
};

export const RISK_TONE: Record<RiskCategory, StatusTone> = {
  minimal: "glacier",
  low: "ion",
  moderate: "solar",
  elevated: "ember",
};

export function riskLabel(r: RiskCategory): string {
  return RISK_LABEL[r];
}

export function statusLabel(s: CommitmentStatus): string {
  return STATUS_META[s].label;
}
