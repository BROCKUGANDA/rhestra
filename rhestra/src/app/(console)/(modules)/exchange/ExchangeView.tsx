"use client";

import React, { useEffect, useMemo, useState } from "react";
import { ModuleFrame } from "@/components/ModuleFrame";
import { CommitmentDetailDrawer } from "@/components/CommitmentDetail";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  Panel,
  PageHeader,
  Progress,
  Select,
  SectionHeading,
} from "@/components/primitives/ui";
import { ProtocolGlyph } from "@/components/glyphs/ProtocolGlyph";
import {
  formatAsset,
  formatDateTime,
  formatPct,
  STATUS_META,
  RISK_TONE,
  riskLabel,
} from "@/lib/protocol/format";
import {
  ASSETS,
  CATEGORY_LABEL,
  type AssetId,
  type Commitment,
  type CommitmentCategory,
  type RiskCategory,
} from "@/lib/protocol/types";
import {
  createSavedView,
  filterSetsEqual,
  loadSavedViews,
  persistSavedViews,
  sanitizeFilterSet,
  type ExchangeFilterSet,
  type SavedExchangeView,
} from "@/lib/client/exchange-views";

const CATEGORIES: (CommitmentCategory | "all")[] = [
  "all",
  "renewable_energy",
  "smb_payments",
  "dao_treasury",
  "procurement",
  "infrastructure_milestones",
  "digital_services",
  "recurring_obligation",
];

const RISKS: (RiskCategory | "all")[] = ["all", "minimal", "low", "moderate", "elevated"];
const MATURITY_WINDOWS = [
  { id: "all", label: "Any maturity", days: 9999 },
  { id: "7", label: "Next 7 days", days: 7 },
  { id: "14", label: "Next 14 days", days: 14 },
  { id: "30", label: "Next 30 days", days: 30 },
];

export function ExchangeView() {
  const [selected, setSelected] = useState<string | null>(null);
  const [category, setCategory] = useState<string>("all");
  const [risk, setRisk] = useState<string>("all");
  const [asset, setAsset] = useState<string>("all");
  const [maturity, setMaturity] = useState<string>("all");
  const [minCollateral, setMinCollateral] = useState("110");
  const [sort, setSort] = useState("maturity");
  const [savedViews, setSavedViews] = useState<SavedExchangeView[]>([]);
  const [showSaveView, setShowSaveView] = useState(false);
  const [saveViewName, setSaveViewName] = useState("");

  useEffect(() => {
    setSavedViews(loadSavedViews());
  }, []);

  const currentFilters: ExchangeFilterSet = { category, risk, asset, maturity, minCollateral, sort };

  const applySavedView = (view: SavedExchangeView) => {
    const f = sanitizeFilterSet(view.filters);
    if (!f) return;
    setCategory(f.category);
    setRisk(f.risk);
    setAsset(f.asset);
    setMaturity(f.maturity);
    setMinCollateral(f.minCollateral);
    setSort(f.sort);
  };

  const saveCurrentView = () => {
    const view = createSavedView(saveViewName, currentFilters);
    if (!view) return;
    setSavedViews((prev) => {
      const next = [view, ...prev.filter((v) => !filterSetsEqual(v.filters, view.filters))].slice(0, 24);
      persistSavedViews(next);
      return next;
    });
    setSaveViewName("");
    setShowSaveView(false);
  };

  const deleteSavedView = (id: string) => {
    setSavedViews((prev) => {
      const next = prev.filter((v) => v.id !== id);
      persistSavedViews(next);
      return next;
    });
  };

  return (
    <ModuleFrame>
      {(s) => {
        const fundable = s.commitments.filter((c) =>
          ["published", "partially_funded"].includes(c.status)
        );
        const filtered = fundable
          .filter((c) => category === "all" || c.category === category)
          .filter((c) => risk === "all" || c.riskCategory === risk)
          .filter((c) => asset === "all" || c.asset === asset)
          .filter((c) => {
            const w = MATURITY_WINDOWS.find((m) => m.id === maturity)!;
            return c.maturityAt - Date.now() <= w.days * 86_400_000;
          })
          .filter((c) => {
            const coverage = (c.collateral.postedAmount / Math.max(c.targetAmount, 1)) * 100;
            return coverage >= Number(minCollateral || 0);
          })
          .sort((a, b) => {
            if (sort === "maturity") return a.maturityAt - b.maturityAt;
            if (sort === "yield") return b.fees.providerYieldBps - a.fees.providerYieldBps;
            return b.targetAmount - a.targetAmount;
          });

        const others = s.commitments.filter(
          (c) => !["published", "partially_funded"].includes(c.status)
        );

        return (
          <div>
            <PageHeader
              glyph={<ProtocolGlyph name="exchange" size={22} />}
              module="Rhestra Exchange"
              title="Discover, compare and fund commitments"
              lede="Every listing is an enforceable obligation with deterministic settlement. Inspect terms and evidence, review exposure, then allocate through your wallet - the validator, not the interface, authorizes the funding."
            />

            <Panel className="mb-5">
              <SectionHeading title="Filters" note="Funding eligibility as the protocol sees it: category, risk band, asset, maturity window, collateral coverage." />
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <Field label="Obligation type">
                  <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c === "all" ? "All types" : CATEGORY_LABEL[c as CommitmentCategory]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Risk category">
                  <Select value={risk} onChange={(e) => setRisk(e.target.value)}>
                    {RISKS.map((r) => (
                      <option key={r} value={r}>
                        {r === "all" ? "All risk bands" : riskLabel(r as RiskCategory)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Asset">
                  <Select value={asset} onChange={(e) => setAsset(e.target.value)}>
                    <option value="all">All assets</option>
                    {(Object.keys(ASSETS) as AssetId[]).map((a) => (
                      <option key={a} value={a}>
                        {ASSETS[a].symbol}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Maturity window">
                  <Select value={maturity} onChange={(e) => setMaturity(e.target.value)}>
                    {MATURITY_WINDOWS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={"Min. collateral coverage\u00A0%"}>
                  <Input
                    inputMode="numeric"
                    value={minCollateral}
                    onChange={(e) => setMinCollateral(e.target.value.replace(/[^0-9]/g, ""))}
                  />
                </Field>
              </div>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <span className="num text-xs text-mist">
                  {filtered.length} of {fundable.length} open commitments match
                </span>
                <div className="w-full sm:w-44">
                  <label htmlFor="exchange-sort" className="sr-only">Sort commitments</label>
                  <Select id="exchange-sort" value={sort} onChange={(e) => setSort(e.target.value)}>
                    <option value="maturity">Sort: nearest maturity</option>
                    <option value="yield">Sort: highest yield</option>
                    <option value="size">Sort: largest target</option>
                  </Select>
                </div>
              </div>
              <div className="mt-4 flex flex-col gap-3 border-t border-hairline/60 pt-4 sm:flex-row sm:items-start sm:justify-between">
                {savedViews.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2" aria-label="Saved filter views">
                    <span className="text-2xs font-semibold uppercase tracking-wider text-mist">Saved views</span>
                    {savedViews.map((view) => (
                      <span
                        key={view.id}
                        data-testid="saved-view-chip"
                        className="inline-flex items-center gap-1 rounded-full border border-hairline bg-alloy/25 py-1 pl-3 pr-1.5 text-xs text-porcelain"
                      >
                        <button type="button" onClick={() => applySavedView(view)} className="max-w-[180px] truncate hover:text-ion">
                          {view.name}
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete saved view ${view.name}`}
                          onClick={() => deleteSavedView(view.id)}
                          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-mist hover:bg-alloy/60 hover:text-porcelain"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-2xs font-semibold uppercase tracking-wider text-mist">Saved views</span>
                )}
                {showSaveView ? (
                  <form
                    className="flex items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      saveCurrentView();
                    }}
                  >
                    <label htmlFor="exchange-save-view-name" className="sr-only">Name for saved view</label>
                    <Input
                      id="exchange-save-view-name"
                      value={saveViewName}
                      onChange={(e) => setSaveViewName(e.target.value)}
                      placeholder="Name this view…"
                      maxLength={40}
                      autoFocus
                      className="w-44"
                    />
                    <Button size="sm" type="submit" variant="primary">Save</Button>
                    <Button size="sm" type="button" variant="ghost" onClick={() => { setShowSaveView(false); setSaveViewName(""); }}>
                      Cancel
                    </Button>
                  </form>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => setShowSaveView(true)}>
                    Save view
                  </Button>
                )}
              </div>
            </Panel>

            {filtered.length === 0 ? (
              <EmptyState
                glyph={<ProtocolGlyph name="exchange" size={28} />}
                title="No commitments match these filters"
                note="Adjust the filters, or widen the maturity window. New commitments appear here the moment they are published on-chain."
              />
            ) : (
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {filtered.map((c) => (
                  <ListingCard key={c.id} c={c} onOpen={() => setSelected(c.id)} />
                ))}
              </div>
            )}

            <Panel className="mt-8">
              <SectionHeading
                title="Protocol history"
                note="Funded, settling, settled and closed commitments - the auditable record."
              />
              <div className="grid gap-2 md:grid-cols-2">
                {others.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => setSelected(c.id)}
                    className="flex items-center justify-between gap-3 rounded-card border border-hairline/70 bg-alloy/15 px-4 py-2.5 text-left transition-colors duration-micro hover:bg-alloy/40"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="num text-2xs text-mist">{c.id}</span>
                        <Badge tone={STATUS_META[c.status].tone}>{STATUS_META[c.status].label}</Badge>
                      </div>
                      <div className="truncate text-[13px] text-porcelain">{c.title}</div>
                    </div>
                    <span className="num shrink-0 text-xs text-mist">
                      {formatAsset(c.targetAmount, c.asset, { compact: true })}
                    </span>
                  </button>
                ))}
              </div>
            </Panel>

            <CommitmentDetailDrawer commitmentId={selected} onClose={() => setSelected(null)} />
          </div>
        );
      }}
    </ModuleFrame>
  );
}

function ListingCard({ c, onOpen }: { c: Commitment; onOpen: () => void }) {
  const pct = (c.fundedAmount / Math.max(c.targetAmount, 1)) * 100;
  const coverage = (c.collateral.postedAmount / Math.max(c.targetAmount, 1)) * 100;
  const days = Math.max(0, Math.round((c.maturityAt - Date.now()) / 86_400_000));
  const windowClosesIn = Math.max(0, Math.round((c.fundingWindow.closesAt - Date.now()) / 86_400_000));
  return (
    <button
      onClick={onOpen}
      className="panel group flex flex-col gap-4 p-4 text-left transition-all duration-standard hover:-translate-y-[2px] hover:border-violet-singularity/35 hover:shadow-lift sm:p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="num text-2xs text-mist">{c.id}</span>
            <Badge tone={STATUS_META[c.status].tone}>{STATUS_META[c.status].label}</Badge>
          </div>
          <h3 className="mt-2 break-words font-display text-[15px] font-semibold leading-snug text-porcelain">
            {c.title}
          </h3>
          <div className="mt-1 break-words text-xs text-mist">
            {c.orgName} · {CATEGORY_LABEL[c.category]}
          </div>
        </div>
        <Badge tone={RISK_TONE[c.riskCategory]} className="shrink-0">{riskLabel(c.riskCategory)}</Badge>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div>
          <div className="num break-words text-[14px] leading-snug text-porcelain">{formatAsset(c.targetAmount, c.asset, { compact: true })}</div>
          <div className="label-micro mt-0.5">Target</div>
        </div>
        <div>
          <div className="num text-[14px] text-glacier">{formatPct(c.fees.providerYieldBps, 2)}</div>
          <div className="label-micro mt-0.5">Yield</div>
        </div>
        <div>
          <div className="num text-[14px] text-porcelain">{coverage.toFixed(0)}%</div>
          <div className="label-micro mt-0.5">Collateral</div>
        </div>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="text-mist">
            {formatAsset(c.fundedAmount, c.asset, { compact: true })} funded
          </span>
          <span className="num text-porcelain">{pct.toFixed(0)}%</span>
        </div>
        <Progress value={pct} tone={pct > 90 ? "glacial" : "aurora"} />
      </div>

      <div className="flex items-center justify-between border-t border-hairline/70 pt-3 text-2xs text-mist">
        <span>Matures {formatDateTime(c.maturityAt)} ({days}d)</span>
        <span className="text-solar">window closes in {windowClosesIn}d</span>
      </div>
    </button>
  );
}
