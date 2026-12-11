"use client";

import React, { useMemo } from "react";
import { motion } from "framer-motion";
import { formatAsset, compactNumber } from "@/lib/protocol/format";
import type { AssetId } from "@/lib/protocol/types";

/**
 * Precision instrumentation.
 * Hand-built SVG instruments - no chart library, no dashboard defaults.
 * Every instrument renders tabular figures and the RHESTRA palette only.
 */

const TONE_STROKE: Record<string, string> = {
  violet: "#9B87FF",
  glacier: "#8FF0D0",
  ion: "#6DE3FF",
  solar: "#FFB86B",
  ember: "#FF6B76",
  mist: "#99A3B5",
};

/* ---------------- Trendline (area + stroke) ---------------- */

export function Trendline({
  data,
  tone = "violet",
  height = 56,
  width = 220,
}: {
  data: number[];
  tone?: keyof typeof TONE_STROKE;
  height?: number;
  width?: number;
}) {
  const { path, area, lastX, lastY } = useMemo(() => {
    if (data.length < 2) {
      return { path: "", area: "", lastX: 0, lastY: height / 2 };
    }
    const min = Math.min(...data);
    const max = Math.max(...data);
    const span = max - min || 1;
    const stepX = width / (data.length - 1);
    const pts = data.map((v, i) => [i * stepX, height - 6 - ((v - min) / span) * (height - 14)]);
    const d = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const a = `${d} L${width},${height} L0,${height} Z`;
    return { path: d, area: a, lastX: pts[pts.length - 1][0], lastY: pts[pts.length - 1][1] };
  }, [data, height, width]);
  const color = TONE_STROKE[tone];
  const gid = `tg-${tone}-${height}`;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" style={{ height }} className="block w-full max-w-full overflow-visible" role="img" aria-label="Trend">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {area ? <path d={area} fill={`url(#${gid})`} /> : null}
      {path ? (
        <motion.path
          d={path}
          fill="none"
          stroke={color}
          strokeWidth="1.75"
          strokeLinecap="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
        />
      ) : null}
      {path ? <circle cx={lastX} cy={lastY} r="2.6" fill={color} /> : null}
    </svg>
  );
}

/* ---------------- Radial gauge ---------------- */

export function Gauge({
  value,
  label,
  tone = "glacier",
  size = 128,
  caption,
}: {
  /** 0..100 */
  value: number;
  label: string;
  tone?: keyof typeof TONE_STROKE;
  size?: number;
  caption?: string;
}) {
  const color = TONE_STROKE[tone];
  const r = size / 2 - 12;
  const cx = size / 2;
  const cy = size / 2;
  const start = -210;
  const sweep = 240;
  const angle = start + (sweep * Math.min(100, Math.max(0, value))) / 100;
  const arc = (fromDeg: number, toDeg: number) => {
    const rad = (a: number) => ((a - 90) * Math.PI) / 180;
    const x1 = cx + r * Math.cos(rad(fromDeg));
    const y1 = cy + r * Math.sin(rad(fromDeg));
    const x2 = cx + r * Math.cos(rad(toDeg));
    const y2 = cy + r * Math.sin(rad(toDeg));
    const large = toDeg - fromDeg > 180 ? 1 : 0;
    return `M${x1.toFixed(2)},${y1.toFixed(2)} A${r},${r} 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)}`;
  };
  return (
    <div className="flex flex-col items-center">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <path d={arc(start, start + sweep)} fill="none" stroke="rgba(153,163,181,0.16)" strokeWidth="7" strokeLinecap="round" />
        <motion.path
          d={arc(start, angle)}
          fill="none"
          stroke={color}
          strokeWidth="7"
          strokeLinecap="round"
          initial={{ opacity: 0.4 }}
          animate={{ opacity: 1 }}
        />
        <text x={cx} y={cy - 2} textAnchor="middle" className="num" fill="#E8EAF2" fontSize={size * 0.2} fontWeight="500">
          {value.toFixed(0)}%
        </text>
        <text x={cx} y={cy + size * 0.16} textAnchor="middle" fill="#99A3B5" fontSize={size * 0.075} letterSpacing="0.08em">
          {label.toUpperCase()}
        </text>
      </svg>
      {caption ? <div className="mt-1 text-center text-xs text-mist">{caption}</div> : null}
    </div>
  );
}

/* ---------------- Horizontal labeled bars ---------------- */

export function HBars({
  rows,
  max,
  tone = "violet",
  unitLabel = "share of deposits",
}: {
  rows: { label: string; value: number; display?: string; tone?: keyof typeof TONE_STROKE }[];
  max?: number;
  tone?: keyof typeof TONE_STROKE;
  unitLabel?: string;
}) {
  const maxV = max ?? Math.max(...rows.map((r) => r.value), 1);
  return (
    <div className="space-y-3">
      {rows.map((r, i) => {
        const color = TONE_STROKE[r.tone ?? tone];
        return (
          <div key={r.label + i}>
            <div className="mb-1 flex items-baseline justify-between gap-3">
              <span className="text-[13px] text-porcelain">{r.label}</span>
              <span className="num text-xs text-mist">{r.display ?? `${((r.value / maxV) * 100).toFixed(1)}%`}</span>
            </div>
            <div className="h-[7px] overflow-hidden rounded-full bg-alloy/70">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${(r.value / maxV) * 100}%` }}
                transition={{ duration: 0.7, delay: i * 0.05, ease: [0.16, 1, 0.3, 1] }}
                className="h-full rounded-full"
                style={{ background: color }}
              />
            </div>
          </div>
        );
      })}
      <div className="label-micro pt-1">{unitLabel}</div>
    </div>
  );
}

/* ---------------- Maturity ladder ---------------- */

export function MaturityLadder({
  buckets,
  unit = "ada",
}: {
  buckets: { label: string; amount: number }[];
  unit?: AssetId;
}) {
  const max = Math.max(...buckets.map((b) => b.amount), 1);
  return (
    <div className="space-y-2.5">
      {buckets.map((b, i) => {
        const overdue = b.label.startsWith("Past");
        const color = overdue ? TONE_STROKE.ember : TONE_STROKE[i % 2 === 0 ? "ion" : "violet"];
        return (
          <div key={b.label} className="flex items-center gap-3">
            <span className="w-28 shrink-0 text-xs text-mist">{b.label}</span>
            <div className="h-5 flex-1 overflow-hidden rounded-[5px] bg-alloy/60">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${(b.amount / max) * 100}%` }}
                transition={{ duration: 0.6, delay: i * 0.04, ease: [0.16, 1, 0.3, 1] }}
                className="flex h-full items-center justify-end rounded-[5px] pr-2"
                style={{ background: `linear-gradient(90deg, ${color}55, ${color}CC)` }}
              >
                {b.amount > 0 ? (
                  <span className="num text-2xs text-porcelain">{compactNumber(b.amount / 1_000_000)}</span>
                ) : null}
              </motion.div>
            </div>
          </div>
        );
      })}
      <div className="label-micro pt-1">millions of base units, 1e6 = 1 {unit.toUpperCase()}</div>
    </div>
  );
}

/* ---------------- Settlement waterfall view ---------------- */

const roleTone: Record<string, string> = {
  protocol_fee: "#FFB86B",
  penalty_fee: "#FF6B76",
  provider_principal: "#8FF0D0",
  provider_yield: "#9B87FF",
  collateral_release: "#6DE3FF",
  originator_remainder: "#99A3B5",
};

const roleLabel: Record<string, string> = {
  protocol_fee: "Protocol fee",
  penalty_fee: "Penalty fee",
  provider_principal: "Provider principal",
  provider_yield: "Provider yield",
  collateral_release: "Collateral release",
  originator_remainder: "Originator remainder",
};

export function WaterfallView({
  lines,
  asset,
  inputAmount,
  conservation,
  compact,
}: {
  lines: { rank: number; toLabel: string; role: string; amount: number; note: string }[];
  asset: AssetId;
  inputAmount: number;
  conservation: { input: number; allocated: number; difference: number };
  compact?: boolean;
}) {
  const max = Math.max(...lines.map((l) => l.amount), 1);
  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <span className="label-micro">Distribution order</span>
        <span className="num text-2xs text-mist">
          in {formatAsset(inputAmount, asset, { compact: true })} · conservation diff{" "}
          {conservation.difference}
        </span>
      </div>
      <div className="space-y-1.5">
        {lines.map((l, i) => (
          <motion.div
            key={l.rank + l.note}
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: i * 0.06, duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="flex items-center gap-3 rounded-[8px] border border-hairline/70 bg-alloy/25 px-3 py-2"
          >
            <span className="num grid h-5 w-5 shrink-0 place-items-center rounded-full border border-hairline text-2xs text-mist">
              {l.rank}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="text-[13px] font-medium text-porcelain">{roleLabel[l.role] ?? l.role}</span>
                <span className="truncate text-xs text-mist">{l.toLabel}</span>
              </div>
              <div className="mt-1 h-[5px] w-full overflow-hidden rounded-full bg-obsidian/60">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${(l.amount / max) * 100}%` }}
                  transition={{ duration: 0.55, delay: i * 0.06, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full rounded-full"
                  style={{ background: roleTone[l.role] ?? TONE_STROKE.mist }}
                />
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div className="num text-[13px] text-porcelain">{formatAsset(l.amount, asset, { compact: true })}</div>
              {!compact ? <div className="text-2xs text-mist">{l.note}</div> : null}
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  );
}

/* ---------------- Capital-flow diagram (funding path) ---------------- */

export function FlowDiagram({
  stages,
}: {
  stages: { label: string; amount?: string; tone: keyof typeof TONE_STROKE }[];
}) {
  return (
    <div className="flex items-stretch gap-0 overflow-x-auto">
      {stages.map((s, i) => (
        <React.Fragment key={s.label + i}>
          <div className="flex min-w-[130px] flex-col items-center justify-center rounded-card border border-hairline bg-alloy/25 px-3 py-3 text-center">
            <span className="text-xs font-medium text-porcelain">{s.label}</span>
            {s.amount ? <span className="num mt-1 text-2xs" style={{ color: TONE_STROKE[s.tone] }}>{s.amount}</span> : null}
          </div>
          {i < stages.length - 1 ? (
            <svg width="44" height="46" viewBox="0 0 44 46" className="shrink-0">
              <path
                d="M2 23 H36"
                stroke={TONE_STROKE[s.tone]}
                strokeWidth="1.5"
                className="flow-path"
                strokeLinecap="round"
              />
              <path d="M36 18 L42 23 L36 28" fill="none" stroke={TONE_STROKE[s.tone]} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : null}
        </React.Fragment>
      ))}
    </div>
  );
}

/* ---------------- State machine strip ---------------- */

const STATE_ORDER = [
  "draft",
  "published",
  "partially_funded",
  "funded",
  "settling",
  "settled",
] as const;

const STATE_COLORS: Record<string, string> = {
  draft: "#99A3B5",
  published: "#6DE3FF",
  partially_funded: "#6DE3FF",
  funded: "#9B87FF",
  settling: "#FFB86B",
  settled: "#8FF0D0",
  expired: "#FFB86B",
  disputed: "#FF6B76",
  recovery: "#FF6B76",
  refunded: "#99A3B5",
};

export function StateStrip({ current }: { current: string }) {
  const failed = ["expired", "disputed", "recovery", "refunded"].includes(current);
  const idx = failed ? -1 : STATE_ORDER.indexOf(current as never);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {STATE_ORDER.map((s, i) => {
        const color = STATE_COLORS[s];
        const reached = idx >= i;
        const active = idx === i;
        return (
          <React.Fragment key={s}>
            <span
              className={`num rounded-full border px-2.5 py-1 text-2xs uppercase tracking-[0.06em] transition-all duration-standard ${
                reached ? "text-porcelain" : "text-mist/60"
              }`}
              style={{
                borderColor: reached ? `${color}66` : "rgba(153,163,181,0.14)",
                background: active ? `${color}1F` : "transparent",
                boxShadow: active ? `0 0 14px ${color}33` : undefined,
              }}
            >
              {s.replace("_", " ")}
            </span>
            {i < STATE_ORDER.length - 1 ? (
              <svg width="14" height="10" viewBox="0 0 14 10">
                <path d="M2 5 H10 M8 2.5 L10.5 5 L8 7.5" stroke={reached ? color : "rgba(153,163,181,0.3)"} strokeWidth="1.3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            ) : null}
          </React.Fragment>
        );
      })}
    </div>
  );
}

export function FailureStrip({ current }: { current: string }) {
  const path = ["funded", "expired", "disputed", "recovery", "refunded"];
  const idx = path.indexOf(current);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {path.map((s, i) => {
        const color = STATE_COLORS[s];
        const reached = idx >= i;
        const active = idx === i;
        return (
          <React.Fragment key={s}>
            <span
              className={`num rounded-full border px-2.5 py-1 text-2xs uppercase tracking-[0.06em] ${reached ? "text-porcelain" : "text-mist/60"}`}
              style={{
                borderColor: reached ? `${color}66` : "rgba(153,163,181,0.14)",
                background: active ? `${color}1F` : "transparent",
              }}
            >
              {s}
            </span>
            {i < path.length - 1 ? (
              <svg width="14" height="10" viewBox="0 0 14 10">
                <path d="M2 5 H10 M8 2.5 L10.5 5 L8 7.5" stroke={reached ? color : "rgba(153,163,181,0.3)"} strokeWidth="1.3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            ) : null}
          </React.Fragment>
        );
      })}
    </div>
  );
}
