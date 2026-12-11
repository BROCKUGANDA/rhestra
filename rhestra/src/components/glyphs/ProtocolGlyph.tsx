import type { SVGProps, ReactElement } from "react";

/**
 * RHESTRA protocol glyphs.
 * Custom icon set for protocol concepts: 24px grid, 1.75px default stroke,
 * round caps, optical alignment. Lucide is used only for ordinary utility
 * actions elsewhere; these glyphs carry the protocol's own language.
 */
export type GlyphName =
  | "commitment"
  | "liquidity"
  | "collateral"
  | "funding"
  | "claims"
  | "settlement"
  | "evidence"
  | "risk"
  | "governance"
  | "graph"
  | "intelligence"
  | "treasury"
  | "developer"
  | "exchange"
  | "capital";

const paths: Record<GlyphName, ReactElement> = {
  commitment: (
    <>
      {/* Diamond commitment with central node and two currents */}
      <path d="M12 3.2 L20.8 12 L12 20.8 L3.2 12 Z" />
      <path d="M5.4 14.4 C 8.2 14.4, 10 12, 12 12 C 14 12, 15.8 9.6, 18.6 9.6" strokeWidth="1.4" opacity="0.85" />
      <path d="M18.6 14.4 C 15.8 14.4, 14 12, 12 12 C 10 12, 8.2 9.6, 5.4 9.6" strokeWidth="1.4" opacity="0.5" />
      <circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none" />
    </>
  ),
  liquidity: (
    <>
      {/* Three currents converging into a channel */}
      <path d="M3 7 C 6 7, 7.4 5.6, 10 5.6 C 12.6 5.6, 14 7, 17 7" />
      <path d="M3 12 C 6 12, 7.4 10.6, 10 10.6 C 12.6 10.6, 14 12, 17 12" />
      <path d="M3 17 C 6 17, 7.4 15.6, 10 15.6 C 12.6 15.6, 14 17, 17 17" />
      <path d="M17 7 L 19.4 7" strokeWidth="2.2" />
      <path d="M17 12 L 21 12" strokeWidth="2.2" />
      <path d="M17 17 L 19.4 17" strokeWidth="2.2" />
    </>
  ),
  collateral: (
    <>
      {/* Vault: outer frame, inner anchor, corner ticks */}
      <rect x="3.6" y="3.6" width="16.8" height="16.8" rx="2.4" />
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 9.6 V12 L13.8 13.4" />
      <path d="M3.6 8 H6 M3.6 16 H6 M18 8 H20.4 M18 16 H20.4" strokeWidth="1.3" />
    </>
  ),
  funding: (
    <>
      {/* Capital entering an allocation window */}
      <path d="M3.5 12 H14" />
      <path d="M10.8 8.4 L14.4 12 L10.8 15.6" />
      <path d="M16.8 4.6 V19.4" />
      <path d="M20.2 7 V17" strokeWidth="1.3" />
    </>
  ),
  claims: (
    <>
      {/* Receipt with claim return arrow */}
      <path d="M6 3.6 H18 V20.4 L15.6 18.6 L13.2 20.4 L10.8 18.6 L8.4 20.4 L6 18.6 Z" />
      <path d="M9 8 H15 M9 11 H15" strokeWidth="1.4" />
      <path d="M12 15.2 H15.2 M13.6 13.8 L15.2 15.2 L13.6 16.6" strokeWidth="1.4" />
    </>
  ),
  settlement: (
    <>
      {/* Deterministic waterfall: descending tiers and the final drop */}
      <path d="M4 6 H11 V11 H15 V16 H20" />
      <path d="M7.5 6 V10.4" strokeWidth="1.3" opacity="0.7" />
      <path d="M13 11 V15.4" strokeWidth="1.3" opacity="0.7" />
      <path d="M20 16 V20.2" strokeWidth="1.4" />
      <circle cx="20" cy="20.6" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  evidence: (
    <>
      {/* Attested document with hash ruled lines */}
      <path d="M6.5 3.6 H17.5 L20.4 6.5 V20.4 H6.5 Z" />
      <path d="M17.5 3.6 V6.5 H20.4" strokeWidth="1.3" />
      <path d="M9.4 10.6 H17.2 M9.4 13.4 H17.2 M9.4 16.2 H13.6" strokeWidth="1.3" />
      <path d="M12.6 9 L11 17.6" strokeWidth="1.1" opacity="0.85" />
    </>
  ),
  risk: (
    <>
      {/* Instrument gauge: arc, threshold, needle */}
      <path d="M4.2 16.8 A 8.6 8.6 0 0 1 19.8 16.8" />
      <path d="M4.2 16.8 H2.9 M19.8 16.8 H21.1" strokeWidth="1.3" />
      <path d="M15.8 6.6 L16.6 5.2" strokeWidth="1.3" opacity="0.85" />
      <path d="M12 14.4 L15.4 9.8" />
      <circle cx="12" cy="14.4" r="1.5" fill="currentColor" stroke="none" />
    </>
  ),
  governance: (
    <>
      {/* Governed configuration: hexagon with tuned rails */}
      <path d="M12 2.9 L20.2 7.6 V16.4 L12 21.1 L3.8 16.4 V7.6 Z" />
      <path d="M8 10 H16 M8 14 H16" strokeWidth="1.3" />
      <circle cx="10.2" cy="10" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="13.8" cy="14" r="1.5" fill="currentColor" stroke="none" />
    </>
  ),
  graph: (
    <>
      {/* Commitment graph: linked obligations */}
      <circle cx="6" cy="6" r="2.2" />
      <circle cx="18" cy="7.4" r="2.2" />
      <circle cx="12" cy="16.6" r="2.4" />
      <path d="M8 6.8 L15.8 7.2 M7.2 8 L10.8 14.8 M16.8 9.4 L13.6 14.8" strokeWidth="1.3" />
    </>
  ),
  intelligence: (
    <>
      {/* Analyst instrument: read-only eye over signals */}
      <path d="M3.4 12 C 6 7.4, 18 7.4, 20.6 12 C 18 16.6, 6 16.6, 3.4 12 Z" />
      <circle cx="12" cy="12" r="2.6" />
      <path d="M19.4 4.4 L21 2.8 M19.4 8 V5 H16.2" strokeWidth="1.3" />
    </>
  ),
  treasury: (
    <>
      {/* Organizational reserve: chest with temporal ticks */}
      <path d="M4 8.4 H20 V18.4 H4 Z" />
      <path d="M4 8.4 C 4 5.8, 6 4.2, 12 4.2 C 18 4.2, 20 5.8, 20 8.4" />
      <circle cx="12" cy="13.4" r="2.4" />
      <path d="M12 11.8 V13.4 L13.2 14.2" strokeWidth="1.2" />
    </>
  ),
  developer: (
    <>
      {/* Integration gateway: bracketed seam */}
      <path d="M8.4 4.6 H5.4 V19.4 H8.4" />
      <path d="M15.6 4.6 H18.6 V19.4 H15.6" />
      <path d="M10.6 9.4 L8 12 L10.6 14.6" strokeWidth="1.3" />
      <path d="M13.4 9.4 L16 12 L13.4 14.6" strokeWidth="1.3" />
    </>
  ),
  exchange: (
    <>
      {/* Marketplace of commitments: offerings on a rail */}
      <path d="M3.6 18.6 H20.4" />
      <path d="M6.4 18.6 V12.4 M12 18.6 V8.6 M17.6 18.6 V14.2" strokeWidth="2.1" />
      <circle cx="6.4" cy="9.8" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="6" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="17.6" cy="11.6" r="1.5" fill="currentColor" stroke="none" />
    </>
  ),
  capital: (
    <>
      {/* Provider portfolio: layered reserves */}
      <path d="M12 3.6 L20 8 L12 12.4 L4 8 Z" />
      <path d="M4 12.4 L12 16.8 L20 12.4" strokeWidth="1.4" opacity="0.8" />
      <path d="M4 16.4 L12 20.8 L20 16.4" strokeWidth="1.4" opacity="0.55" />
    </>
  ),
};

export function ProtocolGlyph({
  name,
  size = 20,
  strokeWidth = 1.75,
  className,
  ...rest
}: {
  name: GlyphName;
  size?: number;
  strokeWidth?: number;
  className?: string;
} & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...rest}
    >
      {paths[name]}
    </svg>
  );
}
