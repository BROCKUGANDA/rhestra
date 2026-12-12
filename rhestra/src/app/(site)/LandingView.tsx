"use client";

import React from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { motion, useReducedMotion } from "framer-motion";
import { useAppState } from "@/lib/client/store";
import { Badge, SkeletonBlock } from "@/components/primitives/ui";
import { ProtocolGlyph, type GlyphName } from "@/components/glyphs/ProtocolGlyph";
import { formatAsset } from "@/lib/protocol/format";

const LatticeHero = dynamic(() => import("@/components/three/LatticeHero"), {
  ssr: false,
  loading: () => <SkeletonBlock h={420} className="rounded-card border-0 bg-transparent" />,
});

export interface LandingStats {
  poolLiquidity: number;
  reserved: number;
  openCapacity: number;
  returned: number;
  commitments: number;
  settledCount: number;
  slot: number;
  blockHeight: number;
  epoch: number;
}

/* ---------------------------------------------------------------- */
/* Scroll-reveal wrapper                                            */
/* ---------------------------------------------------------------- */

function Reveal({
  children,
  delay = 0,
  className,
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-80px" }}
      transition={{ duration: 0.55, delay, ease: [0.16, 1, 0.3, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="label-micro flex items-center gap-2.5 text-violet-singularity">
      <span className="h-px w-6 bg-violet-singularity/50" />
      {children}
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Hero                                                             */
/* ---------------------------------------------------------------- */

function Hero({ stats }: { stats: LandingStats }) {
  const { chain } = useAppState();
  const slot = chain?.slot ?? stats.slot;
  const blockHeight = chain?.blockHeight ?? stats.blockHeight;
  const epoch = chain?.epoch ?? stats.epoch;

  return (
    <section className="relative overflow-hidden pt-[60px]">
      {/* 3D lattice, weighted right-of-centre so the copy reads cleanly */}
      <div
        className="absolute inset-0 opacity-40 sm:opacity-70 lg:opacity-100"
        style={{
          maskImage: "radial-gradient(92% 85% at 74% 42%, black 42%, transparent 98%)",
          WebkitMaskImage: "radial-gradient(92% 85% at 74% 42%, black 42%, transparent 98%)",
        }}
        aria-hidden="true"
      >
        <LatticeHero />
      </div>
      <div className="instrument-grid pointer-events-none absolute inset-0" aria-hidden="true" />

      <div className="relative mx-auto max-w-[1200px] px-4 pb-14 pt-16 md:px-6 md:pb-20 md:pt-24">
        <motion.div
          initial={{ opacity: 0, y: 22 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
          className="max-w-2xl"
        >
          <div className="label-micro flex flex-wrap items-center gap-3">
            <Badge tone="violet" dot>
              Cardano preprod · live simulation
            </Badge>
            <span className="hidden text-mist sm:inline">Commitment-native liquidity layer</span>
          </div>
          <h1 className="mt-6 font-display text-[40px] font-semibold leading-[1.06] tracking-[-0.01em] text-porcelain md:text-[64px]">
            Capital has a destination.
            <br />
            <span className="text-aurora">Liquidity has a purpose.</span>
          </h1>
          <p className="mt-6 max-w-xl text-[15px] leading-relaxed text-mist md:text-base">
            RHESTRA turns time-bound financial obligations into composable on-chain liquidity.
            Commitments are funded under explicit terms, settled through deterministic waterfalls,
            and every transition is enforced by validators - never by an interface.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/console"
              className="inline-flex items-center justify-center rounded-[8px] bg-gradient-to-r from-violet-singularity to-[#7FD8F2] px-5 py-2.5 text-[14px] font-medium text-[#0A0D14] transition-all duration-micro hover:shadow-glowviolet active:brightness-95"
            >
              Open the console
            </Link>
            <Link
              href="/signup"
              className="inline-flex items-center justify-center rounded-[8px] border border-hairline bg-alloy/50 px-5 py-2.5 text-[14px] font-medium text-porcelain transition-all duration-micro hover:border-violet-singularity/40 hover:bg-alloy/80"
            >
              Create an account
            </Link>
            <Link
              href="#primitives"
              className="px-2 py-2.5 text-[13px] text-mist underline decoration-hairline underline-offset-4 transition-colors duration-micro hover:text-porcelain"
            >
              How the primitive works
            </Link>
          </div>
        </motion.div>

        {/* Live instrument strip - real protocol state, SSR-grounded */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.25, ease: [0.16, 1, 0.3, 1] }}
          className="panel mt-14 flex flex-wrap items-center gap-x-10 gap-y-4 px-5 py-4"
        >
          <HeroFigure label="Pool liquidity" value={formatAsset(stats.poolLiquidity, "ada", { compact: true })} />
          <HeroFigure label="Reserved to live commitments" value={formatAsset(stats.reserved, "ada", { compact: true })} />
          <HeroFigure label="Open funding capacity" value={formatAsset(stats.openCapacity, "ada", { compact: true })} />
          <HeroFigure label="Returned to funders" value={formatAsset(stats.returned, "ada", { compact: true })} />
          <div className="hidden md:block" aria-hidden="true">
            <div className="num flex items-center gap-4 text-2xs text-mist">
              <span>
                <span className="text-mist/60">slot</span> {slot.toLocaleString("en-US")}
              </span>
              <span>
                <span className="text-mist/60">block</span> {blockHeight.toLocaleString("en-US")}
              </span>
              <span>
                <span className="text-mist/60">epoch</span> {epoch}
              </span>
              <span className="h-1.5 w-1.5 rounded-full bg-ion anim-blink" />
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}

function HeroFigure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="num text-[19px] leading-none text-porcelain">{value}</div>
      <div className="label-micro mt-1.5">{label}</div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Primitives                                                       */
/* ---------------------------------------------------------------- */

const PRIMITIVES = [
  {
    title: "Commitment objects",
    body: "A commitment is a first-class on-chain object: target amount, purpose, maturity, and the settlement waterfall it will honour. Not a promise in a database row - a datum a validator can read and enforce.",
    svg: (
      <g>
        <rect x="6" y="26" width="144" height="34" rx="8" stroke="#9B87FF" strokeOpacity="0.55" fill="none" />
        <text x="20" y="47" fontSize="9" fill="#99A3B5" fontFamily="var(--font-plex)" textLength="124" lengthAdjust="spacingAndGlyphs">target · terms · maturity</text>
        <path d="M78 60v18" stroke="#6DE3FF" strokeWidth="1.5" className="flow-path" />
        <rect x="56" y="78" width="44" height="26" rx="8" stroke="#6DE3FF" strokeOpacity="0.55" fill="none" />
        <text x="64" y="95" fontSize="9" fill="#99A3B5" fontFamily="var(--font-plex)" textLength="28" lengthAdjust="spacingAndGlyphs">datum</text>
      </g>
    ),
  },
  {
    title: "Liquidity reservations",
    body: "Funding reserves pool liquidity against a specific commitment for a bounded window. Reserved capital stays provably scarce: the same liquidity cannot be promised twice, on-chain, by construction.",
    svg: (
      <g>
        <rect x="14" y="40" width="40" height="26" rx="8" stroke="#8FF0D0" strokeOpacity="0.55" fill="none" />
        <text x="22" y="57" fontSize="9" fill="#99A3B5" fontFamily="var(--font-plex)" textLength="24" lengthAdjust="spacingAndGlyphs">pool</text>
        <rect x="96" y="18" width="54" height="22" rx="8" stroke="#9B87FF" strokeOpacity="0.55" fill="none" />
        <text x="104" y="33" fontSize="9" fill="#99A3B5" fontFamily="var(--font-plex)" textLength="38" lengthAdjust="spacingAndGlyphs">reserve</text>
        <rect x="96" y="66" width="54" height="22" rx="8" stroke="#9B87FF" strokeOpacity="0.25" fill="none" />
        <path d="M54 53 C72 44 80 32 96 30" stroke="#8FF0D0" strokeWidth="1.5" className="flow-path" fill="none" />
        <path d="M54 53 C72 62 80 74 96 77" stroke="#9B87FF" strokeOpacity="0.4" strokeWidth="1.2" strokeDasharray="3 5" fill="none" />
      </g>
    ),
  },
  {
    title: "Settlement waterfalls",
    body: "At maturity, capital moves through an explicit, deterministic waterfall - fees, funder principal, yield, treasury - encoded as validator logic. Nobody keystrokes the payout. The schedule executes.",
    svg: (
      <g>
        <rect x="24" y="16" width="102" height="20" rx="6" stroke="#FFB86B" strokeOpacity="0.6" fill="none" />
        <text x="32" y="30" fontSize="9" fill="#99A3B5" fontFamily="var(--font-plex)" textLength="86" lengthAdjust="spacingAndGlyphs">maturity trigger</text>
        <path d="M78 36v12" stroke="#FFB86B" strokeWidth="1.5" className="flow-path" />
        {[0, 1, 2].map((i) => (
          <g key={i}>
            <rect x={24 + i * 36} y="52" width="30" height="18" rx="5" stroke="#8FF0D0" strokeOpacity="0.45" fill="none" />
            <path d={`M${39 + i * 36} 70v10`} stroke="#6DE3FF" strokeOpacity="0.5" strokeWidth="1.2" className="flow-path" />
          </g>
        ))}
        <rect x="10" y="86" width="141" height="14" rx="5" stroke="#6DE3FF" strokeOpacity="0.4" fill="none" />
        <text x="19" y="97" fontSize="9" fill="#99A3B5" fontFamily="var(--font-plex)" textLength="124" lengthAdjust="spacingAndGlyphs">fees → principal → yield</text>
      </g>
    ),
  },
];

function Primitives() {
  return (
    <section id="primitives" className="relative mx-auto max-w-[1200px] scroll-mt-20 px-4 py-20 md:px-6">
      <Reveal>
        <SectionLabel>The primitive</SectionLabel>
        <h2 className="mt-4 max-w-2xl font-display text-[28px] font-semibold leading-tight text-porcelain md:text-[36px]">
          Three objects, one honest contract between{" "}
          <span className="text-glacial">capital and time.</span>
        </h2>
      </Reveal>
      <div className="mt-10 grid gap-4 md:grid-cols-3">
        {PRIMITIVES.map((p, i) => (
          <Reveal key={p.title} delay={i * 0.08}>
            <div className="panel group h-full transition-colors duration-standard hover:border-violet-singularity/35">
              <svg viewBox="0 0 156 108" className="h-28 w-full" aria-hidden="true">
                {p.svg}
              </svg>
              <h3 className="mt-2 font-display text-[16px] font-semibold text-porcelain">{p.title}</h3>
              <p className="mt-2 text-[13px] leading-relaxed text-mist">{p.body}</p>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- */
/* Lifecycle                                                        */
/* ---------------------------------------------------------------- */

const LIFECYCLE: { key: string; label: string; tone: string }[] = [
  { key: "draft", label: "Draft", tone: "#99A3B5" },
  { key: "published", label: "Published", tone: "#6DE3FF" },
  { key: "funded", label: "Funded", tone: "#9B87FF" },
  { key: "settling", label: "Settling", tone: "#FFB86B" },
  { key: "settled", label: "Settled", tone: "#8FF0D0" },
];

function Lifecycle() {
  return (
    <section id="lifecycle" className="relative scroll-mt-20 border-y border-hairline bg-basalt/30 py-20">
      <div className="mx-auto max-w-[1200px] px-4 md:px-6">
        <Reveal>
          <SectionLabel>Lifecycle</SectionLabel>
          <h2 className="mt-4 max-w-2xl font-display text-[28px] font-semibold leading-tight text-porcelain md:text-[36px]">
            Every transition is a validator decision, <span className="text-aurora">not a button.</span>
          </h2>
          <p className="mt-4 max-w-2xl text-[14px] leading-relaxed text-mist">
            The interface can propose; only the chain can dispose. Publish, fund, attest, execute,
            dispute - each state change carries preconditions the validator checks against the
            datum, the deadline and the evidence registry.
          </p>
        </Reveal>

        <Reveal delay={0.1}>
          <div className="panel mt-10 overflow-x-auto px-6 py-8">
            <svg viewBox="0 0 880 150" className="min-w-[720px]" role="img" aria-label="Commitment lifecycle: draft, published, funded, settling, settled, with dispute and recovery branch">
              <path d="M60 40 H 760" stroke="rgba(153,163,181,0.35)" strokeWidth="1.5" className="flow-path" fill="none" />
              {LIFECYCLE.map((s, i) => {
                const x = 60 + i * 175;
                return (
                  <g key={s.key}>
                    <circle cx={x} cy={40} r={10} fill="#080B13" stroke={s.tone} strokeWidth="2" />
                    <circle cx={x} cy={40} r={4} fill={s.tone} />
                    <text x={x} y={76} textAnchor="middle" fontSize="12" fill="#E8EAF2" fontFamily="var(--font-sora)" fontWeight="500">
                      {s.label}
                    </text>
                    <text x={x} y={94} textAnchor="middle" fontSize="9" fill="#99A3B5" fontFamily="var(--font-plex)">
                      {["configure", "open to pools", "reserved in full", "waterfall executes", "final ledger state"][i]}
                    </text>
                  </g>
                );
              })}
              {/* dispute branch dips below the caption row */}
              <path d="M410 52 C 445 122 505 122 575 122 H 640" stroke="#FF6B76" strokeOpacity="0.65" strokeWidth="1.5" strokeDasharray="4 5" fill="none" />
              <circle cx={672} cy={122} r={9} fill="#080B13" stroke="#FF6B76" strokeWidth="2" />
              <text x={672} y={144} textAnchor="middle" fontSize="10" fill="#FF6B76" fontFamily="var(--font-sora)" fontWeight="500">recovery</text>
              <text x={497} y={118} textAnchor="middle" fontSize="9" fill="#99A3B5" fontFamily="var(--font-plex)">dispute window · arbitrator</text>
            </svg>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- */
/* Instruments                                                      */
/* ---------------------------------------------------------------- */

const INSTRUMENTS: { href: string; glyph: GlyphName; label: string; desc: string }[] = [
  { href: "/exchange", glyph: "exchange", label: "Exchange", desc: "Trade claims on live commitments with order-book precision." },
  { href: "/liquidity", glyph: "liquidity", label: "Liquidity Engine", desc: "Deposit into pools; reservations mark capital scarce on-chain." },
  { href: "/graph", glyph: "graph", label: "Commitment Graph", desc: "The dependency lattice in 3D - every node is a live record." },
  { href: "/studio", glyph: "commitment", label: "Commitment Studio", desc: "Compose terms, waterfall schedule and maturity into a datum." },
  { href: "/settlement", glyph: "settlement", label: "Settlement Network", desc: "Oracle attestations and deterministic execution windows." },
  { href: "/treasury", glyph: "treasury", label: "Treasury Console", desc: "Protocol-owned liquidity, accruals and runway instruments." },
  { href: "/evidence", glyph: "evidence", label: "Evidence Registry", desc: "Attestations and documents anchored to every commitment." },
  { href: "/capital", glyph: "capital", label: "Capital Desk", desc: "Funding strategies, tranches and portfolio-level views." },
  { href: "/risk", glyph: "risk", label: "Risk Observatory", desc: "Concentration, maturity ladders and dispute exposure." },
  { href: "/intelligence", glyph: "intelligence", label: "Rhestra Intelligence", desc: "Protocol analytics distilled into decision-grade signals." },
  { href: "/governance", glyph: "governance", label: "Governance Centre", desc: "Parameter changes with on-chain eligibility and quorum." },
  { href: "/developers", glyph: "developer", label: "Developer Gateway", desc: "OpenAPI surface, event stream and integration guides." },
];

function Instruments() {
  return (
    <section id="instruments" className="relative mx-auto max-w-[1200px] scroll-mt-20 px-4 py-20 md:px-6">
      <Reveal>
        <SectionLabel>Instruments</SectionLabel>
        <h2 className="mt-4 max-w-2xl font-display text-[28px] font-semibold leading-tight text-porcelain md:text-[36px]">
          One console, twelve <span className="text-aurora">precision instruments.</span>
        </h2>
      </Reveal>
      <div className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {INSTRUMENTS.map((m, i) => (
          <Reveal key={m.href} delay={(i % 3) * 0.06}>
            <Link
              href={m.href}
              className="panel group flex h-full flex-col px-5 py-4 transition-all duration-standard hover:border-violet-singularity/40 hover:bg-elevated hover:shadow-lift"
            >
              <div className="flex items-center gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-[10px] border border-hairline bg-alloy/40 text-violet-singularity transition-colors duration-micro group-hover:border-violet-singularity/40 group-hover:text-porcelain">
                  <ProtocolGlyph name={m.glyph} size={17} />
                </span>
                <span className="font-display text-[14px] font-semibold text-porcelain">{m.label}</span>
                <svg
                  className="ml-auto h-3.5 w-3.5 text-mist opacity-0 transition-all duration-micro group-hover:translate-x-0.5 group-hover:opacity-100"
                  viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                >
                  <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
              <p className="mt-3 text-[12.5px] leading-relaxed text-mist">{m.desc}</p>
            </Link>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- */
/* Security / validators                                            */
/* ---------------------------------------------------------------- */

const SECURITY = [
  {
    title: "Deterministic by construction",
    body: "The waterfall is a pure function of the datum and the clock. Same inputs, same ledger outcome - settlement cannot be negotiated at runtime by whoever holds the interface.",
  },
  {
    title: "Evidence before capital",
    body: "Attestations and documents live in the evidence registry, referenced by hash. Disputes resolve against anchored evidence, not screenshots and goodwill.",
  },
  {
    title: "Adversarial by design",
    body: "Explicit threat model: stale oracles, double-reservation, deadline griefing, datum confusion. Each has a stated failure mode and a validator-level answer.",
  },
];

function Security() {
  return (
    <section id="security" className="relative scroll-mt-20 border-t border-hairline bg-basalt/30 py-20">
      <div className="mx-auto max-w-[1200px] px-4 md:px-6">
        <Reveal>
          <SectionLabel>Security posture</SectionLabel>
          <h2 className="mt-4 max-w-2xl font-display text-[28px] font-semibold leading-tight text-porcelain md:text-[36px]">
            Enforced by validators. <span className="text-glacial">Never by an interface.</span>
          </h2>
        </Reveal>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {SECURITY.map((s, i) => (
            <Reveal key={s.title} delay={i * 0.08}>
              <div className="panel h-full px-5 py-5">
                <div className="num text-2xs text-violet-singularity">0{i + 1}</div>
                <h3 className="mt-2 font-display text-[15px] font-semibold text-porcelain">{s.title}</h3>
                <p className="mt-2 text-[13px] leading-relaxed text-mist">{s.body}</p>
              </div>
            </Reveal>
          ))}
        </div>
        <Reveal delay={0.15}>
          <div className="panel mt-4 flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <div>
              <div className="label-micro">Operating base</div>
              <p className="mt-1.5 text-[13px] text-porcelain">
                Built from Nairobi - structured for Africa-to-global flow. <span className="num text-mist">-1.286389, 36.817223</span>
              </p>
            </div>
            <Badge tone="ion">Preprod · simulated · audited blueprint pending</Badge>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- */
/* FAQ teaser                                                       */
/* ---------------------------------------------------------------- */

const FAQ_ITEMS = [
  {
    q: "What exactly is a commitment?",
    a: "A time-bound financial obligation expressed as an on-chain object: who owes what, by when, and how the payoff splits. It composes with pools and other commitments through explicit dependencies.",
  },
  {
    q: "Is this a lending protocol?",
    a: "No. RHESTRA does not match borrowers to lenders. It coordinates liquidity around obligations that already exist - invoices, receivables, project drawdowns - and makes their settlement deterministic.",
  },
  {
    q: "Why does the interface never move capital?",
    a: "Because interfaces are editable and datums are not. Every capital-moving transition in RHESTRA is a validator-verified state change; the console only proposes and displays.",
  },
];

function FaqTeaser() {
  return (
    <section className="mx-auto max-w-[1200px] px-4 py-20 md:px-6">
      <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr]">
        <Reveal>
          <SectionLabel>Questions</SectionLabel>
          <h2 className="mt-4 font-display text-[28px] font-semibold leading-tight text-porcelain md:text-[36px]">
            The short version.
          </h2>
          <Link
            href="/faq"
            className="mt-4 inline-block text-[13px] text-violet-singularity underline decoration-hairline underline-offset-4 transition-colors duration-micro hover:text-porcelain"
          >
            Read the full FAQ
          </Link>
        </Reveal>
        <div className="space-y-3">
          {FAQ_ITEMS.map((f, i) => (
            <Reveal key={f.q} delay={i * 0.07}>
              <details className="panel group px-5 py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-display text-[14px] font-medium text-porcelain [&::-webkit-details-marker]:hidden">
                  {f.q}
                  <svg
                    className="h-4 w-4 shrink-0 text-mist transition-transform duration-micro group-open:rotate-45"
                    viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
                  >
                    <path d="M12 5v14M5 12h14" strokeLinecap="round" />
                  </svg>
                </summary>
                <p className="mt-3 text-[13px] leading-relaxed text-mist">{f.a}</p>
              </details>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- */
/* CTA                                                              */
/* ---------------------------------------------------------------- */

function Cta() {
  return (
    <section className="mx-auto max-w-[1200px] px-4 pb-24 md:px-6">
      <Reveal>
        <div className="relative overflow-hidden rounded-card border border-hairline">
          <div className="absolute inset-0 bg-deep-current" />
          <div className="instrument-grid absolute inset-0" />
          <div className="anim-drift absolute -left-16 -top-16 h-56 w-56 rounded-full bg-ion/10 blur-3xl" />
          <div className="anim-drift absolute -bottom-20 -right-10 h-64 w-64 rounded-full bg-violet-singularity/14 blur-3xl" style={{ animationDelay: "-3s" }} />
          <div className="relative flex flex-col items-start gap-6 px-6 py-12 md:flex-row md:items-center md:justify-between md:px-12">
            <div>
              <h2 className="max-w-xl font-display text-[26px] font-semibold leading-tight text-porcelain md:text-[32px]">
                Own your commitments. <span className="text-aurora">Verify everything.</span>
              </h2>
              <p className="mt-3 max-w-lg text-[14px] leading-relaxed text-mist">
                Open the console to watch live settlement activity, or create an account and take a
                desk in the simulated preprod deployment.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-3">
              <Link
                href="/console"
                className="inline-flex items-center justify-center rounded-[8px] bg-gradient-to-r from-violet-singularity to-[#7FD8F2] px-5 py-2.5 text-[14px] font-medium text-[#0A0D14] transition-all duration-micro hover:shadow-glowviolet active:brightness-95"
              >
                Open the console
              </Link>
              <Link
                href="/signup"
                className="inline-flex items-center justify-center rounded-[8px] border border-hairline bg-alloy/50 px-5 py-2.5 text-[14px] font-medium text-porcelain transition-all duration-micro hover:border-violet-singularity/40 hover:bg-alloy/80"
              >
                Create an account
              </Link>
            </div>
          </div>
        </div>
      </Reveal>
    </section>
  );
}

/* ---------------------------------------------------------------- */

export function LandingView({ initialStats }: { initialStats: LandingStats }) {
  return (
    <>
      <Hero stats={initialStats} />
      <Primitives />
      <Lifecycle />
      <Instruments />
      <Security />
      <FaqTeaser />
      <Cta />
    </>
  );
}
