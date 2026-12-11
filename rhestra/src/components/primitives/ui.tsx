"use client";

import React from "react";
import { motion } from "framer-motion";
import type { StatusTone } from "@/lib/protocol/format";

/* ------------------------------------------------------------------ */
/* Surfaces                                                            */
/* ------------------------------------------------------------------ */

export function Panel({
  children,
  className,
  elevated,
  padding = true,
}: {
  children: React.ReactNode;
  className?: string;
  elevated?: boolean;
  padding?: boolean;
}) {
  return (
    <div
      className={`${elevated ? "panel-elevated" : "panel"} ${padding ? "p-5" : ""} ${className ?? ""}`}
    >
      {children}
    </div>
  );
}

export function SectionHeading({
  title,
  note,
  action,
}: {
  title: string;
  note?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-4 flex items-end justify-between gap-4">
      <div>
        <h2 className="font-display text-[15px] font-semibold tracking-wide text-porcelain">
          {title}
        </h2>
        {note ? <p className="mt-1 text-[13px] leading-snug text-mist">{note}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function PageHeader({
  glyph,
  module,
  title,
  lede,
  actions,
}: {
  glyph: React.ReactNode;
  module: string;
  title: string;
  lede: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-7">
      <div className="flex items-center gap-3">
        <div className="grid h-10 w-10 place-items-center rounded-[10px] border border-hairline bg-alloy/40 text-violet-singularity">
          {glyph}
        </div>
        <div className="label-micro">{module}</div>
      </div>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-3xl">
          <h1 className="font-display text-[26px] font-semibold leading-tight text-porcelain">
            {title}
          </h1>
          <p className="mt-2 text-[14px] leading-relaxed text-mist">{lede}</p>
        </div>
        {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Stat instrument                                                     */
/* ------------------------------------------------------------------ */

export function Stat({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: "violet" | "glacier" | "ion" | "solar" | "ember" | "mist";
}) {
  const toneClass =
    tone === "violet"
      ? "text-violet-singularity"
      : tone === "glacier"
        ? "text-glacier"
        : tone === "ion"
          ? "text-ion"
          : tone === "solar"
            ? "text-solar"
            : tone === "ember"
              ? "text-ember"
              : "text-porcelain";
  return (
    <div className="panel px-4 py-3.5">
      <div className="label-micro">{label}</div>
      <div className={`num mt-2 text-[19px] font-medium leading-none ${toneClass}`}>{value}</div>
      {sub ? <div className="mt-1.5 text-xs leading-snug text-mist">{sub}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Badges                                                              */
/* ------------------------------------------------------------------ */

const toneClasses: Record<StatusTone, string> = {
  mist: "bg-mist/10 text-mist border-mist/25",
  ion: "bg-ion/10 text-ion border-ion/25",
  violet: "bg-violet-singularity/15 text-violet-singularity border-violet-singularity/30",
  glacier: "bg-glacier/10 text-glacier border-glacier/25",
  solar: "bg-solar/10 text-solar border-solar/25",
  ember: "bg-ember/10 text-ember border-ember/25",
};

export function Badge({
  tone,
  children,
  dot,
  className,
}: {
  tone: StatusTone;
  children: React.ReactNode;
  dot?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-2xs font-medium uppercase tracking-[0.08em] ${toneClasses[tone]} ${className ?? ""}`}
    >
      {dot ? <span className="h-1.5 w-1.5 rounded-full bg-current anim-blink" /> : null}
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Buttons                                                             */
/* ------------------------------------------------------------------ */

export function Button({
  children,
  onClick,
  variant = "secondary",
  size = "md",
  disabled,
  loading,
  className,
  title,
  type,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "ghost" | "danger" | "success";
  size?: "sm" | "md";
  disabled?: boolean;
  loading?: boolean;
  className?: string;
  title?: string;
  type?: "button" | "submit";
}) {
  const base =
    "inline-flex items-center justify-center gap-2 rounded-[8px] font-medium transition-all duration-micro ease-micro disabled:cursor-not-allowed disabled:opacity-45";
  const sizes = size === "sm" ? "px-3 py-1.5 text-xs" : "px-4 py-2 text-[13px]";
  const variants = {
    primary:
      "bg-gradient-to-r from-violet-singularity to-[#7FD8F2] text-[#0A0D14] hover:brightness-110 hover:shadow-glowviolet active:brightness-95",
    secondary:
      "bg-alloy/50 text-porcelain border border-hairline hover:border-hairline hover:bg-alloy/80",
    ghost: "text-mist hover:text-porcelain hover:bg-alloy/40",
    danger: "bg-ember/15 text-ember border border-ember/30 hover:bg-ember/25",
    success: "bg-glacier/15 text-glacier border border-glacier/30 hover:bg-glacier/25",
  } as const;
  return (
    <button
      type={type ?? "button"}
      title={title}
      onClick={onClick}
      disabled={disabled || loading}
      className={`${base} ${sizes} ${variants[variant]} ${className ?? ""}`}
    >
      {loading ? (
        <svg className="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
          <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      ) : null}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Fields                                                              */
/* ------------------------------------------------------------------ */

export function Field({
  label,
  hint,
  children,
  required,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  required?: boolean;
}) {
  return (
    <label className="block">
      <span className="label-micro">
        {label}
        {required ? <span className="ml-1 text-violet-singularity">*</span> : null}
      </span>
      <div className="mt-1.5">{children}</div>
      {hint ? <p className="mt-1.5 text-xs leading-snug text-mist">{hint}</p> : null}
    </label>
  );
}

const inputBase =
  "w-full rounded-[8px] border border-hairline bg-alloy/35 px-3 py-2 text-[13px] text-porcelain placeholder:text-mist/50 transition-colors duration-micro focus:border-violet-singularity/60 focus:outline-none focus:ring-2 focus:ring-violet-singularity/20";

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const { className, ...rest } = props;
  return <input {...rest} className={`${inputBase} ${className ?? ""}`} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  const { className, children, ...rest } = props;
  return (
    <select {...rest} className={`${inputBase} appearance-none ${className ?? ""}`}>
      {children}
    </select>
  );
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const { className, ...rest } = props;
  return <textarea {...rest} className={`${inputBase} min-h-[88px] resize-y ${className ?? ""}`} />;
}

/* ------------------------------------------------------------------ */
/* Tabs                                                                */
/* ------------------------------------------------------------------ */

export function Tabs({
  tabs,
  active,
  onChange,
}: {
  tabs: { id: string; label: string; count?: number }[];
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="flex items-center gap-1 border-b border-hairline">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={`relative px-3.5 py-2.5 text-[13px] font-medium transition-colors duration-micro ${
            active === t.id ? "text-porcelain" : "text-mist hover:text-porcelain"
          }`}
        >
          {t.label}
          {typeof t.count === "number" ? (
            <span className="num ml-1.5 text-2xs text-mist">{t.count}</span>
          ) : null}
          {active === t.id ? (
            <motion.div
              layoutId="tab-underline"
              className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-gradient-to-r from-violet-singularity to-ion"
            />
          ) : null}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Progress                                                            */
/* ------------------------------------------------------------------ */

export function Progress({
  value,
  tone = "aurora",
  height = 6,
}: {
  /** 0..100 */
  value: number;
  tone?: "aurora" | "glacial" | "solar" | "ember";
  height?: number;
}) {
  const grad =
    tone === "aurora"
      ? "from-violet-singularity to-ion"
      : tone === "glacial"
        ? "from-glacier to-ion"
        : tone === "solar"
          ? "from-solar to-violet-singularity"
          : "from-solar to-ember";
  return (
    <div className="w-full overflow-hidden rounded-full bg-alloy/70" style={{ height }}>
      <motion.div
        initial={{ width: 0 }}
        animate={{ width: `${Math.min(100, Math.max(0, value))}%` }}
        transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
        className={`h-full rounded-full bg-gradient-to-r ${grad}`}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Data table                                                          */
/* ------------------------------------------------------------------ */

export interface Column<T> {
  key: string;
  header: string;
  render?: (row: T) => React.ReactNode;
  align?: "left" | "right";
  width?: string;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  empty,
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  empty?: React.ReactNode;
}) {
  if (rows.length === 0 && empty) return <>{empty}</>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-hairline">
            {columns.map((c) => (
              <th
                key={c.key}
                style={{ width: c.width }}
                className={`label-micro px-3 py-2.5 text-left font-medium ${c.align === "right" ? "text-right" : ""}`}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={`border-b border-hairline/60 transition-colors duration-micro ${
                onRowClick ? "cursor-pointer hover:bg-alloy/30" : ""
              }`}
            >
              {columns.map((c) => (
                <td key={c.key} className={`px-3 py-2.5 align-middle ${c.align === "right" ? "text-right" : ""}`}>
                  {c.render ? c.render(row) : (row as Record<string, React.ReactNode>)[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Completeness states                                                 */
/* ------------------------------------------------------------------ */

export function SkeletonBlock({ h = 96, className }: { h?: number; className?: string }) {
  return <div className={`skeleton rounded-card ${className ?? ""}`} style={{ height: h }} />;
}

export function EmptyState({
  glyph,
  title,
  note,
  action,
}: {
  glyph?: React.ReactNode;
  title: string;
  note: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-card border border-dashed border-hairline px-8 py-12 text-center">
      {glyph ? <div className="mb-3 text-mist">{glyph}</div> : null}
      <div className="font-display text-[15px] font-medium text-porcelain">{title}</div>
      <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-mist">{note}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title,
  detail,
  onRetry,
}: {
  title: string;
  detail: string;
  onRetry?: () => void;
}) {
  return (
    <div className="rounded-card border border-ember/30 bg-ember/5 px-6 py-5">
      <div className="flex items-start gap-3">
        <svg className="mt-0.5 h-5 w-5 shrink-0 text-ember" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
          <path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <div>
          <div className="font-display text-[15px] font-medium text-porcelain">{title}</div>
          <p className="mt-1 text-[13px] leading-relaxed text-mist">{detail}</p>
          {onRetry ? (
            <div className="mt-3">
              <Button size="sm" variant="secondary" onClick={onRetry}>
                Retry
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Key-value ledger row                                                */
/* ------------------------------------------------------------------ */

export function KV({ k, v, mono = true }: { k: string; v: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-hairline/60 py-2 last:border-0">
      <span className="text-xs text-mist">{k}</span>
      <span className={`${mono ? "num" : ""} text-right text-[13px] text-porcelain`}>{v}</span>
    </div>
  );
}
