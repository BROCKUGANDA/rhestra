"use client";

import React, { useMemo, useState } from "react";
import { ModuleFrame } from "@/components/ModuleFrame";
import { CommitmentDetailDrawer } from "@/components/CommitmentDetail";
import {
  Badge,
  DataTable,
  Panel,
  PageHeader,
  SectionHeading,
  Select,
  Stat,
  KV,
} from "@/components/primitives/ui";
import { HBars, Trendline, WaterfallView } from "@/components/charts/instruments";
import { ProtocolGlyph } from "@/components/glyphs/ProtocolGlyph";
import { formatAsset, formatDateTime, formatPct } from "@/lib/protocol/format";
import { CATEGORY_LABEL, type Commitment, type Reservation } from "@/lib/protocol/types";

const PROVIDERS = [
  { id: "p_demo", label: "Keziah Okafor (you)" },
  { id: "p_dao", label: "Ledger Defence DAO Treasury" },
  { id: "p_vertex", label: "Vertex Liquidity Desk" },
  { id: "p_mara", label: "Mara Basin Fund" },
  { id: "p_sable", label: "Sable & Co Treasury" },
  { id: "p_ind1", label: "Ayo T." },
  { id: "p_ind2", label: "Nadia K." },
];

export function CapitalDeskView() {
  const [providerId, setProviderId] = useState("p_demo");
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <ModuleFrame>
      {(s) => {
        const commitById = new Map<string, Commitment>(s.commitments.map((c) => [c.id, c]));
        const mine = s.reservations.filter((r) => r.providerId === providerId);
        const assetOf = (r: Reservation) => commitById.get(r.commitmentId)?.asset ?? "ada";

        const deployed = mine.filter((r) => r.status === "active");
        const principalAtRisk = deployed.reduce((x, r) => x + r.amount, 0);
        const yieldDue = deployed.reduce(
          (x, r) => x + Math.floor((r.amount * r.yieldBps) / 10_000),
          0
        );
        const repaid = mine.filter((r) => r.status === "repaid");
        const principalReturned = repaid.reduce((x, r) => x + (r.repaidAmount ?? 0), 0);
        const yieldEarned = repaid.reduce((x, r) => x + (r.yieldedAmount ?? 0), 0);
        const impaired = mine.filter((r) => r.status === "refunded" || r.status === "defaulted");
        const impairedRecovered = impaired.reduce((x, r) => x + (r.repaidAmount ?? 0), 0);
        const impairedPrincipal = impaired.reduce((x, r) => x + r.amount, 0);

        const exposureByCategory = new Map<string, number>();
        for (const r of deployed) {
          const cat = commitById.get(r.commitmentId)?.category ?? "unknown";
          exposureByCategory.set(cat, (exposureByCategory.get(cat) ?? 0) + r.amount);
        }
        const categoryRows = [...exposureByCategory.entries()].map(([cat, amt]) => ({
          label: CATEGORY_LABEL[cat as keyof typeof CATEGORY_LABEL] ?? cat,
          value: amt,
          display: formatAsset(amt, deployed.length ? assetOf(deployed[0]) : "ada", { compact: true }),
        }));

        const yieldTrend = repaid
          .sort((a, b) => (a.settledAt ?? 0) - (b.settledAt ?? 0))
          .reduce<number[]>((acc, r, i) => {
            acc.push((acc[i - 1] ?? 0) + (r.yieldedAmount ?? 0) / 1_000_000);
            return acc;
          }, []);
        if (yieldTrend.length < 2) yieldTrend.push(0, yieldEarned / 1_000_000);

        return (
          <div>
            <PageHeader
              glyph={<ProtocolGlyph name="capital" size={22} />}
              module="Capital Desk"
              title="Your reservations, exposure and realized returns"
              lede="A provider portfolio view over the commitment graph: capital deployed, yield accrued by the waterfall, and the recovery history when a commitment failed. Switch identities to audit any provider's book."
              actions={
                <div className="w-64">
                  <Select value={providerId} onChange={(e) => setProviderId(e.target.value)}>
                    {PROVIDERS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </Select>
                </div>
              }
            />

            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Stat label="Principal deployed" value={formatAsset(principalAtRisk, deployed.length ? assetOf(deployed[0]) : "ada", { compact: true })} sub={`${deployed.length} active reservation(s)`} tone="violet" />
              <Stat label="Yield accrued (due)" value={formatAsset(yieldDue, deployed.length ? assetOf(deployed[0]) : "ada", { compact: true })} sub="Paid only through the waterfall" tone="ion" />
              <Stat label="Principal returned" value={formatAsset(principalReturned, "ada", { compact: true })} sub={`${repaid.length} settled reservation(s)`} tone="glacier" />
              <Stat label="Yield earned" value={formatAsset(yieldEarned, "ada", { compact: true })} sub="Realized, deterministic" tone="glacier" />
            </div>

            <div className="mt-5 grid gap-5 lg:grid-cols-[1.4fr_1fr]">
              <Panel>
                <SectionHeading title="Reservation lifecycle" note="Every reservation, from allocation to repaid, refunded or defaulted." />
                <DataTable<Reservation>
                  columns={[
                    { key: "id", header: "ID", render: (r) => <span className="num text-xs">{r.id}</span> },
                    {
                      key: "commitment",
                      header: "Commitment",
                      render: (r) => {
                        const c = commitById.get(r.commitmentId);
                        return (
                          <button onClick={() => setSelected(r.commitmentId)} className="text-left">
                            <span className="num text-2xs text-mist">{r.commitmentId}</span>
                            <div className="text-[13px] text-porcelain hover:text-ion">{c?.title ?? "-"}</div>
                          </button>
                        );
                      },
                    },
                    { key: "amount", header: "Amount", align: "right", render: (r) => <span className="num">{formatAsset(r.amount, assetOf(r), { compact: true })}</span> },
                    { key: "yieldBps", header: "Yield", align: "right", render: (r) => <span className="num">{formatPct(r.yieldBps, 2)}</span> },
                    {
                      key: "repaid",
                      header: "Repaid + yield",
                      align: "right",
                      render: (r) => (
                        <span className="num text-glacier">
                          {r.repaidAmount ? formatAsset(r.repaidAmount + (r.yieldedAmount ?? 0), assetOf(r), { compact: true }) : "-"}
                        </span>
                      ),
                    },
                    {
                      key: "status",
                      header: "Status",
                      align: "right",
                      render: (r) => (
                        <Badge tone={r.status === "repaid" ? "glacier" : r.status === "refunded" ? "mist" : r.status === "defaulted" ? "ember" : "ion"}>
                          {r.status}
                        </Badge>
                      ),
                    },
                    { key: "lockUntil", header: "Lock until", align: "right", render: (r) => <span className="num text-xs text-mist">{formatDateTime(r.lockUntil)}</span> },
                  ]}
                  rows={[...mine].sort((a, b) => b.createdAt - a.createdAt)}
                  rowKey={(r) => r.id}
                  empty={
                    <p className="py-6 text-center text-xs text-mist">
                      This provider holds no reservations yet. Fund a commitment on the Exchange.
                    </p>
                  }
                />
              </Panel>

              <div className="space-y-5">
                <Panel>
                  <SectionHeading title="Exposure by obligation type" note="Concentration the Risk Observatory also monitors." />
                  {categoryRows.length ? (
                    <HBars rows={categoryRows} unitLabel="share of active principal" />
                  ) : (
                    <p className="text-xs text-mist">No active exposure.</p>
                  )}
                </Panel>
                <Panel>
                  <SectionHeading title="Cumulative yield" note="Realized yield through waterfall executions." />
                  <Trendline data={yieldTrend.length > 1 ? yieldTrend : [0, 0]} tone="glacier" width={330} height={72} />
                  <div className="mt-3">
                    <KV k="Impaired principal (refunds)" v={formatAsset(impairedPrincipal, "ada", { compact: true })} />
                    <KV k="Recovered from impairments" v={formatAsset(impairedRecovered, "ada", { compact: true })} />
                    <KV
                      k="Recovery ratio"
                      v={impairedPrincipal > 0 ? `${((impairedRecovered / impairedPrincipal) * 100).toFixed(0)}%` : "n/a"}
                    />
                  </div>
                </Panel>
              </div>
            </div>

            <Panel className="mt-5">
              <SectionHeading
                title="What settlement looks like for your book"
                note="Deterministic distribution across all active reservations of the selected provider, at full authorized repayment."
              />
              {(() => {
                const deployedAll = s.reservations.filter((r) => r.providerId === providerId && r.status === "active");
                if (deployedAll.length === 0) {
                  return <p className="text-xs text-mist">No active reservations to simulate.</p>;
                }
                const principal = deployedAll.reduce((x, r) => x + r.amount, 0);
                const yieldDueAll = deployedAll.reduce((x, r) => x + Math.floor((r.amount * r.yieldBps) / 10_000), 0);
                const input = principal + yieldDueAll;
                const fee = Math.floor((input * s.params.settlementFeeBps) / 10_000);
                const lines = [
                  { rank: 1, toLabel: "Protocol treasury", role: "protocol_fee", amount: fee, note: `Settlement fee ${s.params.settlementFeeBps} bps` },
                  ...deployedAll.map((r, i) => ({
                    rank: i + 2,
                    toLabel: r.providerLabel,
                    role: "provider_principal",
                    amount: r.amount,
                    note: `Principal, reservation ${r.id}`,
                  })),
                  ...deployedAll.map((r, i) => ({
                    rank: deployedAll.length + i + 2,
                    toLabel: r.providerLabel,
                    role: "provider_yield",
                    amount: Math.floor((r.amount * r.yieldBps) / 10_000),
                    note: `Yield ${r.yieldBps} bps, reservation ${r.id}`,
                  })),
                ];
                return (
                  <WaterfallView
                    lines={lines}
                    asset={commitById.get(deployedAll[0].commitmentId)?.asset ?? "ada"}
                    inputAmount={input}
                    conservation={{ input, allocated: lines.reduce((x, l) => x + l.amount, 0), difference: 0 }}
                    compact
                  />
                );
              })()}
            </Panel>

            <CommitmentDetailDrawer commitmentId={selected} onClose={() => setSelected(null)} />
          </div>
        );
      }}
    </ModuleFrame>
  );
}
