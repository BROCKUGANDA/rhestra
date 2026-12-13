"use client";

import React, { useMemo, useState } from "react";
import { ModuleFrame } from "@/components/ModuleFrame";
import { CommitmentDetailDrawer } from "@/components/CommitmentDetail";
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  Panel,
  PageHeader,
  SectionHeading,
  Select,
  Stat,
  KV,
} from "@/components/primitives/ui";
import { Trendline } from "@/components/charts/instruments";
import { ProtocolGlyph } from "@/components/glyphs/ProtocolGlyph";
import { formatAsset, formatDate, daysBetween, STATUS_META } from "@/lib/protocol/format";
import type { Commitment, Organization } from "@/lib/protocol/types";
import { useAppState } from "@/lib/client/store";
import { buildTreasuryCsv, downloadTextFile, hasTreasuryRows, treasuryExportFileName } from "@/lib/client/export";

export function TreasuryView() {
  const { session, pushToast } = useAppState();
  const [orgId, setOrgId] = useState("");
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <ModuleFrame>
      {(s) => {
        // Default to the signed-in member's workspace, then the first org.
        const org: Organization | undefined =
          s.organizations.find((o) => o.id === (orgId || session?.orgId)) ?? s.organizations[0];
        if (!org) {
          return (
            <div>
              <PageHeader
                glyph={<ProtocolGlyph name="treasury" size={22} />}
                module="Treasury Console"
                title="Organizational capital and scheduled obligations"
                lede="One view of the organization's commitments: what is locked as collateral, what matures this month, and whether the treasury comfortably covers the settlement calendar."
              />
              <EmptyState
                title="No organization yet"
                note="Treasury views appear once your workspace exists. Create an account or join a workspace to begin."
              />
            </div>
          );
        }
        const mine = s.commitments.filter((c) => c.orgId === org.id);

        const exportTreasuryCsv = () => {
          if (!hasTreasuryRows(mine)) {
            pushToast({ title: "Nothing to export", detail: "This organization has no commitments yet.", tone: "attention" });
            return;
          }
          const ok = downloadTextFile(
            treasuryExportFileName(org.id),
            buildTreasuryCsv({ org, commitments: mine, reservations: s.reservations }),
            "text/csv"
          );
          pushToast(
            ok
              ? { title: "Treasury CSV downloaded", detail: `${org.name}: commitments and linked reservations in base units.`, tone: "success" }
              : { title: "Download unavailable", detail: "Your browser blocked the file download.", tone: "error" }
          );
        };

        const obligations = mine
          .filter((c) => !["draft"].includes(c.status))
          .sort((a, b) => a.maturityAt - b.maturityAt);

        const collateralLocked = mine.reduce(
          (x, c) => x + (c.collateral.releasedAt ? 0 : c.collateral.postedAmount),
          0
        );

        /* 8-week cash-flow forecast: obligations due minus incoming repayments estimate. */
        const weeks = Array.from({ length: 8 }, (_, i) => ({
          label: `W+${i + 1}`,
          due: 0,
          incoming: 0,
        }));
        for (const c of obligations) {
          const w = Math.min(7, Math.max(0, Math.floor(daysBetween(Date.now(), c.maturityAt) / 7)));
          if (c.status === "funded" || c.status === "settling") {
            // repayment obligation: funded capital + yield leaves the originator
            weeks[w].due += c.fundedAmount;
          }
          if (["published", "partially_funded"].includes(c.status)) {
            // expected repayment inflow for the provider side is not originator cash; skip
          }
        }
        const forecast = weeks.map((w) => w.due);
        const due30 = obligations
          .filter((c) => daysBetween(Date.now(), c.maturityAt) <= 30 && c.maturityAt > Date.now())
          .reduce((x, c) => x + c.fundedAmount, 0);
        const runway = due30 > 0 ? org.treasuryLovelace / Math.max(due30, 1) : 99;

        return (
          <div>
            <PageHeader
              glyph={<ProtocolGlyph name="treasury" size={22} />}
              module="Treasury Console"
              title="Organizational capital and scheduled obligations"
              lede="One view of the organization's commitments: what is locked as collateral, what matures this month, and whether the treasury comfortably covers the settlement calendar."
              actions={
                <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:flex-row sm:items-end">
                  <div className="w-full sm:w-60">
                    <label htmlFor="treasury-org" className="sr-only">
                      Organization workspace
                    </label>
                    <Select id="treasury-org" value={org.id} onChange={(e) => setOrgId(e.target.value)}>
                      {s.organizations.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <Button
                    variant="secondary"
                    onClick={exportTreasuryCsv}
                    disabled={!hasTreasuryRows(mine)}
                    title={hasTreasuryRows(mine) ? "Download commitments and reservations as CSV" : "No commitments for this organization yet"}
                  >
                    Export CSV
                  </Button>
                </div>
              }
            />

            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Stat label="Treasury (ADA)" value={formatAsset(org.treasuryLovelace, "ada", { compact: true })} sub="Unencumbered balance" tone="ion" />
              <Stat label="Treasury (tUSDM)" value={formatAsset(org.treasuryTusdm, "tusdm", { compact: true })} sub="Devnet test stablecoin" tone="violet" />
              <Stat label="Collateral locked" value={formatAsset(collateralLocked, "ada", { compact: true })} sub="Across live commitments" tone="solar" />
              <Stat label="Runway vs 30-day dues" value={`${runway.toFixed(1)}x`} sub={`${formatAsset(due30, "ada", { compact: true })} due inside 30 days`} tone={runway < 1.5 ? "ember" : "glacier"} />
            </div>

            <div className="mt-5 grid gap-5 lg:grid-cols-[1.5fr_1fr]">
              <Panel>
                <SectionHeading title="Settlement calendar" note="Every obligation in maturity order with its current protocol state." />
                <DataTable<Commitment>
                  columns={[
                    { key: "id", header: "ID", render: (c) => <span className="num text-xs">{c.id}</span> },
                    {
                      key: "title",
                      header: "Obligation",
                      render: (c) => (
                        <button onClick={() => setSelected(c.id)} className="break-words text-left text-[13px] text-porcelain hover:text-ion">
                          {c.title}
                        </button>
                      ),
                    },
                    { key: "status", header: "State", render: (c) => <Badge tone={STATUS_META[c.status].tone}>{STATUS_META[c.status].label}</Badge> },
                    { key: "due", header: "Due", align: "right", render: (c) => <span className="num text-xs">{formatDate(c.maturityAt)}</span> },
                    { key: "amount", header: "Settlement", align: "right", render: (c) => <span className="num">{formatAsset(c.fundedAmount || c.targetAmount, c.asset, { compact: true })}</span> },
                    { key: "coll", header: "Collateral", align: "right", render: (c) => <span className="num text-xs text-mist">{formatAsset(c.collateral.postedAmount, c.collateral.postedAsset, { compact: true })}</span> },
                  ]}
                  rows={obligations}
                  rowKey={(c) => c.id}
                  empty={<p className="py-6 text-center text-xs text-mist">No obligations for this organization yet.</p>}
                />
              </Panel>

              <div className="space-y-5">
                <Panel>
                  <SectionHeading title="8-week repayment forecast" note="Funded capital leaving the treasury at each maturity week." />
                  <Trendline data={forecast.length > 1 ? forecast : [0, 0]} tone="solar" width={330} height={76} />
                  <div className="mt-3 space-y-1.5">
                    {weeks.filter((w) => w.due > 0).length === 0 ? (
                      <p className="text-xs text-mist">No funded maturities in the next 8 weeks.</p>
                    ) : (
                      weeks
                        .filter((w) => w.due > 0)
                        .map((w) => (
                          <div key={w.label} className="flex items-center justify-between text-xs">
                            <span className="text-mist">{w.label}</span>
                            <span className="num text-porcelain">{formatAsset(w.due, "ada", { compact: true })}</span>
                          </div>
                        ))
                    )}
                  </div>
                </Panel>
                <Panel>
                  <SectionHeading title="Organization record" />
                  <KV k="Kind" v={org.kind.replace("_", " ")} mono={false} />
                  <KV k="Wallet address" v={org.address} />
                  <KV k="Live commitments" v={`${mine.filter((c) => !["settled", "refunded"].includes(c.status)).length}`} />
                  <KV k="Closed commitments" v={`${mine.filter((c) => ["settled", "refunded"].includes(c.status)).length}`} />
                  <KV k="Member since" v={formatDate(org.createdAt)} />
                </Panel>
              </div>
            </div>

            <CommitmentDetailDrawer commitmentId={selected} onClose={() => setSelected(null)} />
          </div>
        );
      }}
    </ModuleFrame>
  );
}
