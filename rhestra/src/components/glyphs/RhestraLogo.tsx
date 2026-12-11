import type { CSSProperties } from "react";

export type LogoVariant =
  | "violet-on-obsidian"
  | "mono-white"
  | "mono-black"
  | "light-background";

const palettes: Record<
  LogoVariant,
  { currents: string; node: string; outer: string; planes: string[] }
> = {
  "violet-on-obsidian": {
    currents: "#9B87FF",
    node: "#E8EAF2",
    outer: "rgba(153,163,181,0.55)",
    planes: ["rgba(155,135,255,0.22)", "rgba(109,227,255,0.20)", "rgba(143,240,208,0.20)"],
  },
  "mono-white": {
    currents: "#FFFFFF",
    node: "#FFFFFF",
    outer: "rgba(255,255,255,0.6)",
    planes: ["rgba(255,255,255,0.16)", "rgba(255,255,255,0.16)", "rgba(255,255,255,0.16)"],
  },
  "mono-black": {
    currents: "#000000",
    node: "#000000",
    outer: "rgba(0,0,0,0.6)",
    planes: ["rgba(0,0,0,0.14)", "rgba(0,0,0,0.14)", "rgba(0,0,0,0.14)"],
  },
  "light-background": {
    currents: "#6C4DF6",
    node: "#141A25",
    outer: "rgba(32,43,58,0.5)",
    planes: ["rgba(108,77,246,0.18)", "rgba(30,140,180,0.16)", "rgba(40,170,130,0.16)"],
  },
};

/**
 * The RHESTRA symbol.
 *
 * Visual metaphor, in fixed geometry on a 48-grid:
 *  - two opposing currents crossing at the centre (liquidity in motion)
 *  - a central commitment point where the currents meet
 *  - three connected geometric planes (the three planes of a commitment:
 *    funding, collateral and settlement)
 *  - a stable outer structure (the enforceable rules of the protocol)
 */
export function RhestraSymbol({
  size = 28,
  variant = "violet-on-obsidian",
  className,
  style,
}: {
  size?: number;
  variant?: LogoVariant;
  className?: string;
  style?: CSSProperties;
}) {
  const p = palettes[variant];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className={className}
      style={style}
    >
      {/* Stable outer structure */}
      <path
        d="M24 2.6 L42.4 13.2 L42.4 34.8 L24 45.4 L5.6 34.8 L5.6 13.2 Z"
        stroke={p.outer}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {/* Three connected planes */}
      <path d="M24 9.5 L31 26 L17 26 Z" fill={p.planes[0]} />
      <path d="M13.5 32.5 L21.5 32.5 L17.5 39 Z" fill={p.planes[1]} />
      <path d="M34.5 32.5 L26.5 32.5 L30.5 39 Z" fill={p.planes[2]} />
      {/* Two opposing currents */}
      <path
        d="M8 31 C 16 31, 20 24, 24 24 C 28 24, 32 17, 40 17"
        stroke={p.currents}
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <path
        d="M40 31 C 32 31, 28 24, 24 24 C 20 24, 16 17, 8 17"
        stroke={p.currents}
        strokeWidth="1.9"
        strokeLinecap="round"
        opacity="0.62"
      />
      {/* Central commitment point */}
      <circle cx="24" cy="24" r="3.1" fill={p.node} />
      <circle cx="24" cy="24" r="1.4" fill={p.currents} />
    </svg>
  );
}

/** Primary horizontal wordmark: symbol + Sora-set RHESTRA lockup. */
export function RhestraWordmark({
  variant = "violet-on-obsidian",
  size = 26,
  className,
}: {
  variant?: LogoVariant;
  size?: number;
  className?: string;
}) {
  const ink =
    variant === "mono-black"
      ? "#0A0D14"
      : variant === "light-background"
        ? "#141A25"
        : "#E8EAF2";
  return (
    <span
      className={`inline-flex items-center gap-2.5 select-none ${className ?? ""}`}
    >
      <RhestraSymbol size={size} variant={variant} />
      <span
        className="font-display font-semibold tracking-[0.22em]"
        style={{ color: ink, fontSize: size * 0.62, lineHeight: 1 }}
      >
        RHESTRA
      </span>
    </span>
  );
}
