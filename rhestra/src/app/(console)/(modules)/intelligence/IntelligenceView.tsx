"use client";

import React, { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { ModuleFrame } from "@/components/ModuleFrame";
import {
  Badge,
  Button,
  Field,
  KV,
  Panel,
  PageHeader,
  SectionHeading,
  Select,
  SkeletonBlock,
} from "@/components/primitives/ui";
import { WaterfallView } from "@/components/charts/instruments";
import { ProtocolGlyph, type GlyphName } from "@/components/glyphs/ProtocolGlyph";
import { formatAsset } from "@/lib/protocol/format";
import type { AgentReport } from "@/lib/protocol/api";

const AGENT_META: Record<string, { glyph: GlyphName; blurb: string }> = {
  "Commitment Analyst": { glyph: "commitment", blurb: "Interprets commitment terms and flags guard conflicts." },
  "Liquidity Analyst": { glyph: "liquidity", blurb: "Identifies funding gaps, utilization and concentration." },
  "Evidence Analyst": { glyph: "evidence", blurb: "Reviews documentation completeness and contested attestations." },
  "Treasury Analyst": { glyph: "treasury", blurb: "Forecasts scheduled capital requirements per organization." },
  "Settlement Analyst": { glyph: "settlement", blurb: "Explains settlement readiness and outstanding conditions." },
  "Scenario Analyst": { glyph: "risk", blurb: "Simulates alternative maturity and repayment conditions." },
};

interface ScenarioResult {
  report: AgentReport;
  waterfall: {
    lines: { rank: number; toLabel: string; role: string; amount: number; note: string }[];
    asset: "ada" | "tusdm";
    inputAmount: number;
    conservation: { input: number; allocated: number; difference: number };
    shortfall: boolean;
  } | null;
}

export function IntelligenceView() {
  const [reports, setReports] = useState<AgentReport[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [scenarioCommitment, setScenarioCommitment] = useState("CM-SOLINSTALL");
  const [fraction, setFraction] = useState(85);
  const [shift, setShift] = useState(0);
  const [scenario, setScenario] = useState<ScenarioResult | null>(null);
  const [simBusy, setSimBusy] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/intelligence", { cache: "no-store" });
        const data = await res.json();
        setReports(data.reports);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const runScenario = useCallback(async () => {
    setSimBusy(true);
    try {
      const res = await fetch("/api/intelligence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "scenario",
          commitmentId: scenarioCommitment,
          repaymentFraction: fraction,
          maturityShiftDays: shift,
        }),
      });
      const data: ScenarioResult = await res.json();
      setScenario(data);
    } finally {
      setSimBusy(false);
    }
  }, [scenarioCommitment, fraction, shift]);

  return (
    <ModuleFrame>
      {() => (
        <div>
          <PageHeader
            glyph={<ProtocolGlyph name="intelligence" size={22} />}
            module="Rhestra Intelligence"
            title="Six read-only analyst agents over live protocol state"
            lede="The agents propose, explain, simulate and prepare. They cannot sign, cannot move funds, cannot invent attestations and cannot override a validator. Risk outputs are decision support, never creditworthiness judgments."
          />

          <div className="mb-6 rounded-card border border-violet-singularity/30 bg-violet-singularity/8 px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="text-violet-singularity">
                <ProtocolGlyph name="governance" size={16} />
              </span>
              <span className="text-[13px] font-medium text-porcelain">Permission model: read-only by default</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-mist">
              Financial actions require explicit wallet authorization. AI-generated risk scores are
              presented as structural analysis with stated assumptions - never as objective
              creditworthiness or proof of repayment.
            </p>
          </div>

          {loading ? (
            <div className="grid gap-5 lg:grid-cols-2">
              <SkeletonBlock h={220} />
              <SkeletonBlock h={220} />
              <SkeletonBlock h={220} />
              <SkeletonBlock h={220} />
            </div>
          ) : null}

          {reports ? (
            <div className="grid gap-5 lg:grid-cols-2">
              {reports.map((r, i) => {
                const meta = AGENT_META[r.agent] ?? { glyph: "intelligence" as GlyphName, blurb: "" };
                return (
                  <motion.div
                    key={r.agent}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.06, duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                  >
                    <Panel className="h-full">
                      <div className="flex items-start gap-3">
                        <span className="mt-0.5 text-violet-singularity">
                          <ProtocolGlyph name={meta.glyph} size={20} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="font-display text-[15px] font-semibold text-porcelain">{r.agent}</h3>
                            <Badge tone="violet">{r.permissions}</Badge>
                          </div>
                          <div className="text-xs text-mist">{meta.blurb}</div>
                          <p className="mt-3 text-[13px] leading-snug text-porcelain">{r.headline}</p>
                          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5">
                            {r.metrics.map((m) => (
                              <span key={m.label} className="text-2xs text-mist">
                                {m.label} <span className="num ml-1 text-porcelain">{m.value}</span>
                              </span>
                            ))}
                          </div>
                          <div className="mt-3 space-y-2">
                            {r.findings.map((f, fi) => (
                              <div key={fi} className="flex gap-2.5">
                                <span
                                  className={`mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full ${
                                    f.severity === "critical" ? "bg-ember" : f.severity === "attention" ? "bg-solar" : "bg-glacier"
                                  }`}
                                />
                                <div>
                                  <span className="text-[13px] text-porcelain">{f.title}</span>
                                  <p className="text-xs leading-relaxed text-mist">{f.detail}</p>
                                </div>
                              </div>
                            ))}
                          </div>
                          <div className="mt-3 rounded-lg border border-hairline bg-alloy/25 px-3 py-2 text-xs leading-relaxed text-mist">
                            <span className="label-micro mr-2">Recommendation</span>
                            {r.recommendation}
                          </div>
                        </div>
                      </div>
                    </Panel>
                  </motion.div>
                );
              })}
            </div>
          ) : null}

          {/* Scenario simulator */}
          <Panel className="mt-6">
            <SectionHeading
              title="Scenario Analyst console"
              note="Recompute the deterministic waterfall under alternative repayment and maturity assumptions. Nothing is executed; this is simulation only."
            />
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Commitment">
                <Select value={scenarioCommitment} onChange={(e) => setScenarioCommitment(e.target.value)}>
                  {Array.from(new Set(["CM-SOLINSTALL", "CM-AMANI", "CM-KILIFI3", "CM-DAO2"])).map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={`Repayment level: ${fraction}%`}>
                <input
                  type="range"
                  min={40}
                  max={120}
                  value={fraction}
                  onChange={(e) => setFraction(Number(e.target.value))}
                  className="mt-2.5 w-full accent-[#9B87FF]"
                />
              </Field>
              <Field label={`Maturity shift: ${shift > 0 ? "+" : ""}${shift} days`}>
                <input
                  type="range"
                  min={-14}
                  max={21}
                  value={shift}
                  onChange={(e) => setShift(Number(e.target.value))}
                  className="mt-2.5 w-full accent-[#6DE3FF]"
                />
              </Field>
            </div>
            <div className="mt-4">
              <Button variant="primary" loading={simBusy} onClick={() => void runScenario()}>
                Run scenario
              </Button>
            </div>

            {scenario ? (
              <div className="mt-5 grid gap-5 lg:grid-cols-[1.3fr_1fr]">
                <div>
                  {scenario.waterfall ? (
                    <WaterfallView
                      lines={scenario.waterfall.lines}
                      asset={scenario.waterfall.asset}
                      inputAmount={scenario.waterfall.inputAmount}
                      conservation={scenario.waterfall.conservation}
                      compact
                    />
                  ) : (
                    <p className="text-xs text-mist">Waterfall unavailable for this commitment.</p>
                  )}
                  <p className="mt-3 text-xs leading-relaxed text-mist">{scenario.report.recommendation}</p>
                </div>
                <div>
                  <KV k="Headline" v={scenario.report.headline} mono={false} />
                  {scenario.report.metrics.map((m) => (
                    <KV key={m.label} k={m.label} v={m.value} />
                  ))}
                  {scenario.report.findings.map((f, i) => (
                    <div key={i} className="mt-2 flex gap-2 rounded-card border border-hairline bg-alloy/20 px-3 py-2">
                      <span
                        className={`mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full ${
                          f.severity === "critical" ? "bg-ember" : f.severity === "attention" ? "bg-solar" : "bg-glacier"
                        }`}
                      />
                      <div>
                        <span className="text-[13px] text-porcelain">{f.title}</span>
                        <p className="text-xs text-mist">{f.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </Panel>
        </div>
      )}
    </ModuleFrame>
  );
}
