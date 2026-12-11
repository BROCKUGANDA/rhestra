"use client";

import React, { useMemo, useState } from "react";
import { ModuleFrame } from "@/components/ModuleFrame";
import { CommitmentDetailDrawer } from "@/components/CommitmentDetail";
import {
  Badge,
  Panel,
  PageHeader,
  SectionHeading,
  Stat,
  KV,
  Button,
  DataTable,
} from "@/components/primitives/ui";
import { Gauge, HBars, MaturityLadder, WaterfallView } from "@/components/charts/instruments";
import { ProtocolGlyph } from "@/components/glyphs/ProtocolGlyph";
import { formatAsset, formatPct, riskLabel, RISK_TONE, daysBetween } from "@/lib/protocol/format";
import { CATEGORY_LABEL, RISK_LABEL, type Commitment } from "@/lib/protocol/types";

export function RiskView() {
  const [selected, setSelected] = useState<string | null>(null);
  const [stressPct, setStressPct] = useState(70);

  return (
    <ModuleFrame>
      {(s) => {
        const live = s.commitments.filter((c) => !["draft", "settled", "refunded"].includes(c.status));
        const deployed = live.filter((c) => ["funded", "settling", "expired", "disputed", "recovery"].includes(c.status));

        /* Concentration per category across all active reservations */
        const byCategory = new Map<string, { amount: number; asset: Commitment["asset"] }>();
        for (const r of s.reservations.filter((x) => x.status === "active")) {
          const c = s.commitments.find((x) => x.id === r.commitmentId);
          if (!c) continue;
          const prev = byCategory.get(c.category) ?? { amount: 0, asset: c.asset };
          byCategory.set(c.category, { amount: prev.amount + r.amount, asset: c.asset });
        }
        const totalActive = [...byCategory.values()].reduce((x, v) => x + v.amount, 0);
        const catRows = [...byCategory.entries()].map(([cat, v]) => ({
          label: CATEGORY_LABEL[cat as keyof typeof CATEGORY_LABEL] ?? cat,
          value: v.amount,
          display: formatAsset(v.amount, v.asset, { compact: true }),
        }));

        /* Maturity ladder of funded capital */
        const buckets = [
          { label: "Past due", amount: 0 },
          { label: "0-7 days", amount: 0 },
          { label: "8-14 days", amount: 0 },
          { label: "15-30 days", amount: 0 },
          { label: "31-60 days", amount: 0 },
          { label: "60+ days", amount: 0 },
        ];
        for (const c of deployed) {
          const d = daysBetween(Date.now(), c.maturityAt);
          const amt = c.fundedAmount;
          if (d < 0) buckets[0].amount += amt;
          else if (d <= 7) buckets[1].amount += amt;
          else if (d <= 14) buckets[2].amount += amt;
          else if (d <= 30) buckets[3].amount += amt;
          else if (d <= 60) buckets[4].amount += amt;
          else buckets[5].amount += amt;
        }

        /* Collateral coverage table */
        const coverageRows = live.map((c) => {
          const coverage = (c.collateral.postedAmount / Math.max(c.targetAmount, 1)) * 10_000;
          const headroom = coverage - c.collateral.requiredRatioBps;
          return { c, coverage, headroom };
        });

        /* Stress scenario: partial repayment across the book */
        const stress = useMemo(() => {
          const rows = s.commitments
            .filter((c) => ["funded", "settling"].includes(c.status))
            .map((c) => {
              const active = s.reservations.filter((r) => r.commitmentId === c.id && r.status === "active");
              const principal = active.reduce((x, r) => x + r.amount, 0);
              const input = Math.floor((principal * stressPct) / 100);
              const afterFee = input - Math.floor((input * s.params.settlementFeeBps) / 10_000);
              const recovery = principal > 0 ? Math.min(100, (afterFee / principal) * 100) : 100;
              return { c, principal, input, recovery };
            });
          const atRisk = rows.filter((r) => r.recovery < 100);
          const shortfallTotal = rows.reduce(
            (x, r) => x + Math.max(0, r.principal - r.input),
            0
          );
          return { rows, atRisk, shortfallTotal };
        }, [s, stressPct]);

        const avgCoverage =
          deployed.length > 0
            ? deployed.reduce((x, c) => x + (c.collateral.postedAmount / Math.max(c.targetAmount, 1)) * 10_000, 0) / deployed.length
            : 0;
        const elevatedShare =
          deployed.length > 0
            ? (deployed.filter((c) => c.riskCategory === "elevated" || c.riskCategory === "moderate").length / deployed.length) * 100
            : 0;

        return (
          <div>
            <PageHeader
              glyph={<ProtocolGlyph name="risk" size={22} />}
              module="Risk Observatory"
              title="Concentration, maturity and collateral instrumentation"
              lede="Risk in RHESTRA is structural: category concentration, maturity clustering and collateral headroom. Nothing here implies guaranteed repayment - the honest exposure statement is always waterfall-based."
            />

            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Stat label="Avg collateral coverage" value={formatPct(Math.round(avgCoverage), 1)} sub={`Minimum ${formatPct(s.params.minCollateralRatioBps, 0)}`} tone="ion" />
              <Stat label="Deployed commitments" value={`${deployed.length}`} sub={`${formatAsset(deployed.reduce((x, c) => x + c.fundedAmount, 0), "ada", { compact: true })} at risk of obligation failure`} tone="violet" />
              <Stat label="Moderate + elevated share" value={`${elevatedShare.toFixed(0)}%`} sub="Self-declared bands, cross-checked below" tone={elevatedShare > 40 ? "solar" : "mist"} />
              <Stat label="Active reservations" value={`${s.reservations.filter((r) => r.status === "active").length}`} sub={`${formatAsset(totalActive, "ada", { compact: true })} principal deployed`} tone="mist" />
            </div>

            <div className="mt-5 grid gap-5 lg:grid-cols-2">
              <Panel>
                <SectionHeading title="Category concentration" note="Share of active principal by obligation type across all pools." />
                <HBars rows={catRows} unitLabel="share of active principal" />
              </Panel>
              <Panel>
                <SectionHeading title="Maturity ladder" note="Funded principal by settlement deadline. Clusters near term demand liquidity attention." />
                <MaturityLadder buckets={buckets} />
              </Panel>
            </div>

            <Panel className="mt-5">
              <SectionHeading
                title="Collateral coverage by commitment"
                note="Headroom above the required ratio. Negative headroom blocks funding by pool policy and validator guard."
              />
              <DataTable<{
                c: Commitment;
                coverage: number;
                headroom: number;
              }>
                columns={[
                  { key: "id", header: "Commitment", render: (r) => (
                    <button onClick={() => setSelected(r.c.id)} className="text-left">
                      <span className="num text-2xs text-mist">{r.c.id}</span>
                      <div className="text-[13px] text-porcelain hover:text-ion">{r.c.title}</div>
                    </button>
                  ) },
                  { key: "risk", header: "Band", render: (r) => <Badge tone={RISK_TONE[r.c.riskCategory]}>{RISK_LABEL[r.c.riskCategory]}</Badge> },
                  { key: "posted", header: "Collateral", align: "right", render: (r) => <span className="num">{formatAsset(r.c.collateral.postedAmount, r.c.collateral.postedAsset, { compact: true })}</span> },
                  { key: "required", header: "Required", align: "right", render: (r) => <span className="num">{formatPct(r.c.collateral.requiredRatioBps, 0)}</span> },
                  { key: "coverage", header: "Coverage", align: "right", render: (r) => (
                    <span className={`num ${r.headroom < 0 ? "text-ember" : r.headroom < 500 ? "text-solar" : "text-glacier"}`}>
                      {formatPct(Math.round(r.coverage), 1)}
                    </span>
                  ) },
                  { key: "headroom", header: "Headroom", align: "right", render: (r) => (
                    <span className={`num ${r.headroom < 0 ? "text-ember" : "text-mist"}`}>
                      {r.headroom >= 0 ? `+${formatPct(Math.round(r.headroom), 1)}` : formatPct(Math.round(r.headroom), 1)}
                    </span>
                  ) },
                  { key: "status", header: "Status", align: "right", render: (r) => <Badge tone={r.c.status === "funded" ? "violet" : r.c.status === "settling" ? "solar" : "ion"}>{r.c.status.replace("_", " ")}</Badge> },
                ]}
                rows={coverageRows.sort((a, b) => a.headroom - b.headroom)}
                rowKey={(r) => r.c.id}
              />
            </Panel>

            <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_1.5fr]">
              <Panel>
                <SectionHeading title="Stress scenario" note="Uniform partial repayment across funded commitments." />
                <div className="mb-4">
                  <label className="label-micro">Repayment level</label>
                  <input
                    type="range"
                    min={40}
                    max={100}
                    value={stressPct}
                    onChange={(e) => setStressPct(Number(e.target.value))}
                    className="mt-2 w-full accent-[#9B87FF]"
                  />
                  <div className="num mt-1 text-xs text-mist">{stressPct}% of principal repaid</div>
                </div>
                <Gauge
                  value={stress.rows.length ? (stress.rows.reduce((x, r) => x + r.recovery, 0) / stress.rows.length) : 100}
                  label="avg recovery"
                  tone={stressPct < 70 ? "ember" : stressPct < 90 ? "solar" : "glacier"}
                  size={140}
                  caption={`Aggregate shortfall ${formatAsset(stress.shortfallTotal, "ada", { compact: true })}`}
                />
                <div className="mt-4">
                  <KV k="Commitments with shortfall" v={`${stress.atRisk.length} of ${stress.rows.length}`} />
                  <KV k="Collateral recoverable" v={formatAsset(s.commitments.filter((c) => ["funded", "settling", "expired"].includes(c.status)).reduce((x, c) => x + c.collateral.postedAmount, 0), "ada", { compact: true })} />
                  <KV k="Dispute bond" v={formatAsset(s.params.disputeBondLovelace, "ada")} />
                </div>
                <p className="mt-3 text-2xs leading-relaxed text-mist">
                  A blockchain cannot verify that an off-chain invoice or delivery is genuine.
                  Collateral shapes recovery; it never guarantees repayment.
                </p>
              </Panel>
              <Panel>
                <SectionHeading title="Loss scenarios per commitment" note="Deterministic waterfall under the selected stress level." />
                <div className="space-y-4">
                  {stress.rows.map(({ c, principal, input, recovery }) => {
                    const afterFee = input - Math.floor((input * s.params.settlementFeeBps) / 10_000);
                    const lines = [
                      { rank: 1, toLabel: "Protocol treasury", role: "protocol_fee", amount: Math.floor((input * s.params.settlementFeeBps) / 10_000), note: "Settlement fee" },
                      { rank: 2, toLabel: "Providers (pro rata)", role: "provider_principal", amount: Math.min(afterFee, principal), note: recovery < 100 ? `Recovery ${recovery.toFixed(0)}% of principal` : "Principal in full" },
                      ...(afterFee > principal
                        ? [
                            {
                              rank: 3,
                              toLabel: "Providers (pro rata)",
                              role: "provider_yield",
                              amount: afterFee - principal,
                              note: "Partial yield",
                            },
                          ]
                        : []),
                    ];
                    return (
                      <div key={c.id} className="rounded-card border border-hairline bg-alloy/20 p-3">
                        <div className="mb-2 flex items-center justify-between">
                          <button onClick={() => setSelected(c.id)} className="text-left text-[13px] text-porcelain hover:text-ion">
                            <span className="num text-2xs text-mist">{c.id}</span> {c.title}
                          </button>
                          <Badge tone={recovery < 100 ? "ember" : "glacier"}>{recovery.toFixed(0)}% recovery</Badge>
                        </div>
                        <WaterfallView
                          lines={lines}
                          asset={c.asset}
                          inputAmount={input}
                          conservation={{ input, allocated: lines.reduce((x, l) => x + l.amount, 0), difference: 0 }}
                          compact
                        />
                      </div>
                    );
                  })}
                </div>
              </Panel>
            </div>

            <CommitmentDetailDrawer commitmentId={selected} onClose={() => setSelected(null)} />
          </div>
        );
      }}
    </ModuleFrame>
  );
}
