"use client";

import React, { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { motion } from "framer-motion";
import { useAppState } from "@/lib/client/store";
import { ModuleFrame } from "@/components/ModuleFrame";
import { Panel, SectionHeading, Stat, Badge, Button, SkeletonBlock } from "@/components/primitives/ui";
import { FeedRow } from "@/components/primitives/ToastHost";
import { ProtocolGlyph } from "@/components/glyphs/ProtocolGlyph";
import { Trendline, StateStrip } from "@/components/charts/instruments";
import {
  formatAsset,
  formatPct,
  STATUS_META,
  timeAgo,
} from "@/lib/protocol/format";
import type { Commitment } from "@/lib/protocol/types";
import type { ProtocolSnapshot } from "@/lib/protocol/api";

const GraphCanvas = dynamic(() => import("@/components/three/GraphCanvas"), {
  ssr: false,
  loading: () => <SkeletonBlock h={320} className="rounded-card" />,
});

function stats(s: ProtocolSnapshot) {
  const poolLiquidity = s.pools.reduce((sum, p) => sum + p.deposited, 0);
  const reserved = s.pools.reduce((sum, p) => sum + p.reserved, 0);
  const fundedVolume = s.commitments
    .filter((c) => c.status !== "draft")
    .reduce((sum, c) => sum + c.fundedAmount, 0);
  const settled = s.commitments.filter((c) => c.status === "settled");
  const returned = settled.reduce((sum, c) => sum + c.returnedAmount, 0);
  const live = s.commitments.filter((c) =>
    ["published", "partially_funded"].includes(c.status)
  );
  const openCapacity = live.reduce((sum, c) => sum + (c.targetAmount - c.fundedAmount), 0);
  return { poolLiquidity, reserved, fundedVolume, returned, live, openCapacity, settledCount: settled.length };
}

/* ---------------- Hero ---------------- */

function Hero({ s }: { s: ProtocolSnapshot }) {
  const st = stats(s);
  return (
    <section className="relative overflow-hidden rounded-card border border-hairline">
      <div className="absolute inset-0 bg-deep-current" />
      <div className="instrument-grid absolute inset-0" />
      <div className="anim-drift absolute -right-24 -top-24 h-72 w-72 rounded-full bg-violet-singularity/14 blur-3xl" />
      <div className="relative px-4 py-8 sm:px-6 sm:py-10 md:px-10 md:py-12">
        <div className="label-micro text-violet-singularity">Cardano · commitment-native liquidity layer</div>
        <h1 className="mt-4 max-w-3xl break-words font-display text-[28px] font-semibold leading-[1.12] text-porcelain sm:text-[34px] md:text-[42px]">
          Capital has a destination.{" "}
          <span className="text-aurora">Liquidity has a purpose.</span>
        </h1>
        <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-mist">
          RHESTRA turns time-bound financial obligations into composable on-chain liquidity:
          commitments are funded under explicit terms, settled through deterministic waterfalls,
          and every transition is enforced by validators - never by an interface.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Link href="/exchange">
            <Button variant="primary">Enter the Exchange</Button>
          </Link>
          <Link href="/studio">
            <Button variant="secondary">Create a commitment</Button>
          </Link>
          <Link href="/graph">
            <Button variant="ghost">Open the 3D commitment graph</Button>
          </Link>
        </div>
        <div className="mt-8 flex flex-wrap items-center gap-x-8 gap-y-3">
          <HeroFigure label="Pool liquidity" value={formatAsset(st.poolLiquidity, "ada", { compact: true })} />
          <HeroFigure label="Reserved to live commitments" value={formatAsset(st.reserved, "ada", { compact: true })} />
          <HeroFigure label="Open funding capacity" value={formatAsset(st.openCapacity, "ada", { compact: true })} />
          <HeroFigure label="Settled commitments" value={`${st.settledCount}`} />
        </div>
      </div>
    </section>
  );
}

function HeroFigure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="num text-[17px] text-porcelain">{value}</div>
      <div className="label-micro mt-1">{label}</div>
    </div>
  );
}

/* ---------------- Market pulse ---------------- */

function CommitmentRow({
  c,
  onSelect,
}: {
  c: Commitment;
  onSelect: (id: string) => void;
}) {
  const meta = STATUS_META[c.status];
  const pct = (c.fundedAmount / Math.max(c.targetAmount, 1)) * 100;
  const matureDays = Math.round((c.maturityAt - Date.now()) / 86_400_000);
  return (
    <button
      onClick={() => onSelect(c.id)}
      className="group flex min-h-[118px] w-full flex-col gap-2.5 rounded-card border border-hairline/70 bg-alloy/20 px-4 py-3 text-left transition-all duration-micro hover:border-violet-singularity/35 hover:bg-alloy/45"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="num shrink-0 whitespace-nowrap text-2xs text-mist">{c.id}</span>
            <Badge tone={meta.tone} className="shrink-0 whitespace-nowrap">{meta.label}</Badge>
          </div>
          <div className="mt-1 min-w-0 truncate text-[13px] font-medium text-porcelain" title={c.title}>
            {c.title}
          </div>
          <div className="mt-0.5 line-clamp-2 text-xs leading-tight text-mist" title={c.orgName}>
            {c.orgName}
          </div>
        </div>
        <div className="min-w-[84px] shrink-0 text-right">
          <div className="num whitespace-nowrap text-[13px] text-porcelain">
            {formatAsset(c.targetAmount, c.asset, { compact: true })}
          </div>
          <div className="label-micro mt-0.5">target</div>
        </div>
      </div>
      <div className="mt-auto flex items-center gap-3">
        <span className="num w-10 shrink-0 text-[13px] text-porcelain">{pct.toFixed(0)}%</span>
        <div className="h-[5px] min-w-0 flex-1 overflow-hidden rounded-full bg-obsidian/70">
          <div
            className="h-full rounded-full bg-gradient-to-r from-violet-singularity to-ion"
            style={{ width: pct + "%" }}
          />
        </div>
        <div className="flex shrink-0 items-baseline gap-1.5">
          <span className={"num whitespace-nowrap text-[13px] " + (matureDays < 5 && c.status !== "settled" ? "text-solar" : "text-mist")}>
            {matureDays >= 0 ? matureDays + "d" : -matureDays + "d late"}
          </span>
          <span className="label-micro">maturity</span>
        </div>
      </div>
    </button>
  );
}
/* ---------------- Page ---------------- */

export function OverviewView() {
  const { snapshot, refresh, pushToast } = useAppState();
  const [graphSel, setGraphSel] = useState<string | null>(null);

  return (
    <ModuleFrame>
      {(s) => {
        const st = stats(s);
        const pulse = s.commitments
          .filter((c) => ["published", "partially_funded", "funded", "settling"].includes(c.status))
          .sort((a, b) => a.maturityAt - b.maturityAt)
          .slice(0, 6);
        const flow = [
          st.fundedVolume,
          st.fundedVolume * 1.02,
          st.fundedVolume * 0.99,
          st.fundedVolume * 1.04,
          st.fundedVolume * 1.06,
          st.fundedVolume * 1.05,
          st.fundedVolume * 1.08,
        ];
        const utilization = s.pools.map((p) => ({
          label: p.name,
          value: p.deposited > 0 ? (p.reserved / p.deposited) * 100 : 0,
          display: `${((p.reserved / Math.max(p.deposited, 1)) * 100).toFixed(0)}% reserved`,
        }));
        return (
          <div className="space-y-8">
            <Hero s={s} />

            {/* Stats band */}
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Stat
                label="Funded volume"
                value={formatAsset(st.fundedVolume, "ada", { compact: true })}
                sub="Cumulative allocations into commitments"
                tone="violet"
              />
              <Stat
                label="Returned to providers"
                value={formatAsset(st.returned, "ada", { compact: true })}
                sub={`${st.settledCount} waterfall executions, deterministic`}
                tone="glacier"
              />
              <Stat
                label="Pool utilization"
                value={`${((st.reserved / Math.max(st.poolLiquidity, 1)) * 100).toFixed(0)}%`}
                sub={`${s.pools.length} pools · policy-bounded reservations`}
                tone="ion"
              />
              <Stat
                label="Live commitments"
                value={`${st.live.length}`}
                sub={`${formatAsset(st.openCapacity, "ada", { compact: true })} open on the Exchange`}
                tone="mist"
              />
            </div>

            {/* Graph + pulse */}
            <div className="grid items-stretch gap-5 lg:grid-cols-[1.6fr_1fr]">
              <Panel padding={false} className="flex h-full flex-col overflow-hidden">
                <div className="border-b border-hairline px-5 py-3.5">
                  <SectionHeading
                    title="Commitment graph"
                    note="Live protocol state, rendered as the funding structure. Click a node to isolate it."
                    action={
                      <Link href="/graph" className="text-xs text-ion hover:text-porcelain">
                        Full view →
                      </Link>
                    }
                  />
                </div>
                <div className="relative min-h-[320px] w-full flex-1 sm:min-h-[380px] lg:min-h-[420px]">
                  <GraphCanvas
                    commitments={s.commitments}
                    pools={s.pools}
                    selectedId={graphSel}
                    onSelect={setGraphSel}
                    onHover={(c) => {
                      if (c) pushToast({ title: `${c.id} · ${c.title}`, detail: `${STATUS_META[c.status].label} · matures in ${Math.max(0, Math.round((c.maturityAt - Date.now()) / 86_400_000))}d`, tone: "info" });
                    }}
                  />
                </div>
              </Panel>

              <div className="space-y-5">
                <Panel>
                  <SectionHeading
                    title="Market pulse"
                    note="Sorted by maturity - the nearest settlement windows first."
                  />
                  <div className="space-y-2">
                    {pulse.length === 0 ? (
                      <p className="py-4 text-xs text-mist">
                        No live commitments yet. Create one in Commitment Studio to see it here.
                      </p>
                    ) : (
                      pulse.map((c) => (
                        <CommitmentRow key={c.id} c={c} onSelect={(id) => setGraphSel(id)} />
                      ))
                    )}
                  </div>
                </Panel>
                <Panel>
                  <SectionHeading title="Reserved capital" note="Per-pool reservation ratios." />
                  <Trendline data={flow} tone="violet" width={320} height={64} />
                  <div className="mt-4 space-y-3">
                    {utilization.length === 0 ? (
                      <p className="text-xs text-mist">No liquidity pools yet.</p>
                    ) : (
                      utilization.map((u) => (
                        <div key={u.label} className="flex items-center justify-between gap-3">
                          <span className="text-[13px] text-porcelain">{u.label}</span>
                          <span className="num text-xs text-mist">{u.display}</span>
                        </div>
                      ))
                    )}
                  </div>
                </Panel>
              </div>
            </div>

            {/* Live feed + protocol notes */}
            <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
              <Panel>
                <SectionHeading
                  title="Protocol events"
                  note="Every transition emits an auditable event. Feed is live over SSE."
                  action={<Badge tone="ion" dot>Streaming</Badge>}
                />
                <div className="max-h-[300px] overflow-y-auto pr-1">
                  {s.events.length === 0 ? (
                    <p className="py-4 text-xs text-mist">No protocol events yet. Actions emit auditable events here.</p>
                  ) : (
                    s.events.slice(0, 14).map((e) => <FeedRow key={e.id} event={e} />)
                  )}
                </div>
              </Panel>
              <Panel>
                <SectionHeading
                  title="What RHESTRA enforces"
                  note="The interface never holds authority; validators do."
                />
                <div className="space-y-3">
                  {[
                    {
                      g: "commitment" as const,
                      t: "Commitment objects",
                      d: "On-chain obligations with amount, maturity, beneficiaries, collateral and settlement rules.",
                    },
                    {
                      g: "liquidity" as const,
                      t: "Liquidity reservations",
                      d: "Providers allocate under explicit limits, fees and lock periods - policy-checked, not vibes-checked.",
                    },
                    {
                      g: "settlement" as const,
                      t: "Deterministic waterfalls",
                      d: "Distribution order is fixed by the protocol: fees, principal, yield, collateral, remainder - exact conservation.",
                    },
                    {
                      g: "evidence" as const,
                      t: "Evidence and attestation registry",
                      d: "Hashes and attestations are recorded; an off-chain claim is never presented as guaranteed repayment.",
                    },
                  ].map((row) => (
                    <div key={row.t} className="flex gap-3">
                      <span className="mt-0.5 text-violet-singularity">
                        <ProtocolGlyph name={row.g} size={18} />
                      </span>
                      <div>
                        <div className="text-[13px] font-medium text-porcelain">{row.t}</div>
                        <p className="mt-0.5 text-xs leading-relaxed text-mist">{row.d}</p>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-4 rounded-card border border-hairline bg-alloy/25 px-4 py-3">
                  <div className="label-micro">Settlement state machine</div>
                  <div className="mt-2 overflow-x-auto pb-1">
                    <StateStrip current="funded" />
                  </div>
                </div>
              </Panel>
            </div>

            {/* Editorial */}
            <Panel className="relative overflow-hidden">
              <div className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-violet-singularity to-ion" />
              <div className="pl-2">
                <div className="label-micro">Why this is not lending</div>
                <p className="mt-3 font-editorial text-[22px] italic leading-snug text-porcelain">
                  &ldquo;Money should not have to sit idle while someone else needs liquidity. A
                  commitment is not a borrower - it is a scheduled, verifiable destination for
                  capital that already exists.&rdquo;
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-mist">
                  <span>Fee architecture: origination {formatPct(s.params.originationFeeBps, 2)} · settlement {formatPct(s.params.settlementFeeBps, 2)}</span>
                  <span className="text-mist/50">·</span>
                  <span>Minimum collateral coverage {formatPct(s.params.minCollateralRatioBps, 0)}</span>
                  <span className="text-mist/50">·</span>
                  <button onClick={() => void refresh()} className="text-ion hover:text-porcelain">
                    Refresh index
                  </button>
                </div>
              </div>
            </Panel>
          </div>
        );
      }}
    </ModuleFrame>
  );
}
