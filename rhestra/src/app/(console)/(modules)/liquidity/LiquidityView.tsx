"use client";

import React, { useCallback, useState } from "react";
import { ModuleFrame } from "@/components/ModuleFrame";
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  Field,
  Input,
  KV,
  Panel,
  PageHeader,
  SectionHeading,
  Tabs,
} from "@/components/primitives/ui";
import { HBars, Gauge } from "@/components/charts/instruments";
import { ProtocolGlyph } from "@/components/glyphs/ProtocolGlyph";
import { formatAsset, formatDateTime, formatPct } from "@/lib/protocol/format";
import { CATEGORY_LABEL, type Pool, type Reservation, type Commitment } from "@/lib/protocol/types";
import { useAppState } from "@/lib/client/store";
import { shortHash } from "@/lib/protocol/format";

export function LiquidityView() {
  const { session, pushToast, playTone, buzz, refresh, can } = useAppState();
  const [tab, setTab] = useState("pools");
  const [depositAmt, setDepositAmt] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const poolAction = useCallback(
    async (poolId: string, action: "deposit" | "withdraw", amountStr: string) => {
      const amount = Math.round(Number(amountStr || 0) * 1_000_000);
      if (!Number.isFinite(amount) || amount <= 0) {
        pushToast({ title: "Enter a valid amount", tone: "attention" });
        return;
      }
      setBusy(poolId + action);
      try {
        const res = await fetch("/api/pools", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            poolId,
            amount,
            providerId: session?.providerId ?? "p_demo",
            providerLabel: session?.label ?? "Provider",
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          pushToast({ title: action === "deposit" ? "Deposit rejected" : "Withdrawal rejected", detail: data.message, tone: "error" });
          playTone("warning");
          return;
        }
        pushToast({ title: data.message, detail: `tx ${shortHash(data.txHash)}`, tone: "success" });
        playTone("allocation");
        buzz();
        await refresh();
        setDepositAmt((m) => ({ ...m, [poolId]: "" }));
      } finally {
        setBusy(null);
      }
    },
    [pushToast, playTone, buzz, refresh]
  );

  return (
    <ModuleFrame>
      {(s) => {
  const commitById = new Map<string, Commitment>(s.commitments.map((c) => [c.id, c]));
  const reservations: Reservation[] = s.reservations;

  return (
    <div>
      <PageHeader
        glyph={<ProtocolGlyph name="liquidity" size={22} />}
        module="Liquidity Engine"
        title="Pools, reservations and utilization"
        lede="Providers deposit into pools; pools reserve capital against eligible commitments under explicit policy. Only unreserved capital can leave - the engine blocks withdrawals that would strand a funded commitment."
      />

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: "pools", label: "Pools", count: s.pools.length },
          { id: "reservations", label: "Reservations", count: reservations.length },
          { id: "policy", label: "Policies" },
        ]}
      />

      <div className="mt-6">
        {tab === "pools" ? (
          s.pools.length === 0 ? (
            <EmptyState
              title="No liquidity pools yet"
              note="Pools appear here once an operator creates one. Providers deposit into pools, and pools reserve capital against eligible commitments."
            />
          ) : (
          <div className="grid gap-5 xl:grid-cols-3">
            {s.pools.map((p) => {
              const util = p.deposited > 0 ? (p.reserved / p.deposited) * 100 : 0;
              return (
                <Panel key={p.id} className="flex flex-col gap-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <h3 className="font-display text-[15px] font-semibold text-porcelain">{p.name}</h3>
                      <div className="mt-0.5 text-xs text-mist">Operated by {p.operator}</div>
                    </div>
                    <Badge tone={p.asset === "ada" ? "ion" : "violet"}>{p.asset === "ada" ? "ADA" : "tUSDM"}</Badge>
                  </div>
                  <div className="flex justify-between gap-3">
                    <Gauge value={util} label="Reserved" tone={util > 80 ? "ember" : util > 60 ? "solar" : "glacier"} size={104} />
                    <div className="flex flex-1 flex-col justify-center gap-2 text-right">
                      <div>
                        <div className="num text-[14px] text-porcelain">{formatAsset(p.deposited, p.asset, { compact: true })}</div>
                        <div className="label-micro">Deposited</div>
                      </div>
                      <div>
                        <div className="num text-[14px] text-violet-singularity">{formatAsset(p.reserved, p.asset, { compact: true })}</div>
                        <div className="label-micro">Reserved</div>
                      </div>
                      <div>
                        <div className="num text-[14px] text-glacier">{formatAsset(p.returned, p.asset, { compact: true })}</div>
                        <div className="label-micro">Returned</div>
                      </div>
                    </div>
                  </div>
                  <div className="border-t border-hairline pt-3">
                    <div className="label-micro mb-2">Your position (demo provider)</div>
                    {(() => {
                      const pos = p.positions.find((x) => x.providerId === "p_demo");
                      const reservedByYou = reservations
                        .filter((r) => r.providerId === "p_demo" && r.poolId === p.id && r.status === "active")
                        .reduce((x, r) => x + r.amount, 0);
                      return (
                        <>
                          <KV k="Deposited" v={pos ? formatAsset(pos.deposited, p.asset) : "0.00 ADA"} />
                          <KV k="Reserved to live commitments" v={formatAsset(reservedByYou, p.asset)} />
                          <div className="mt-3 grid grid-cols-2 gap-2">
                            <Input
                              inputMode="decimal"
                              placeholder={`Deposit ${p.asset === "ada" ? "ADA" : "tUSDM"}`}
                              value={depositAmt[p.id] ?? ""}
                              onChange={(e) => setDepositAmt((m) => ({ ...m, [p.id]: e.target.value.replace(/[^0-9.]/g, "") }))}
                            />
                            <div className="flex gap-2">
                              <Button size="sm" variant="primary" disabled={!can("pool_deposit")} title={can("pool_deposit") ? undefined : "Requires organization member role"} loading={busy === p.id + "deposit"} onClick={() => void poolAction(p.id, "deposit", depositAmt[p.id] ?? "")}>
                                Deposit
                              </Button>
                              <Button size="sm" variant="secondary" disabled={!can("pool_withdraw")} title={can("pool_withdraw") ? undefined : "Requires organization member role"} loading={busy === p.id + "withdraw"} onClick={() => void poolAction(p.id, "withdraw", depositAmt[p.id] ?? "")}>
                                Withdraw
                              </Button>
                            </div>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                </Panel>
              );
            })}
          </div>
          )
        ) : null}

        {tab === "reservations" ? (
          <Panel>
            <SectionHeading
              title="All reservations"
              note="Each reservation is a policy-checked allocation with a fixed yield and lock period."
            />
            <DataTable<Reservation>
              columns={[
                { key: "id", header: "ID", render: (r) => <span className="num text-xs">{r.id}</span> },
                { key: "providerLabel", header: "Provider" },
                {
                  key: "commitment",
                  header: "Commitment",
                  render: (r) => {
                    const c = commitById.get(r.commitmentId);
                    return (
                      <div>
                        <span className="num text-2xs text-mist">{r.commitmentId}</span>
                        <div className="text-[13px] text-porcelain">{c?.title ?? "-"}</div>
                      </div>
                    );
                  },
                },
                { key: "pool", header: "Pool", render: (r) => s.pools.find((p) => p.id === r.poolId)?.name ?? <span className="text-mist">direct</span> },
                { key: "amount", header: "Amount", align: "right", render: (r) => <span className="num">{formatAsset(r.amount, commitById.get(r.commitmentId)?.asset ?? "ada", { compact: true })}</span> },
                { key: "yieldBps", header: "Yield", align: "right", render: (r) => <span className="num">{formatPct(r.yieldBps, 2)}</span> },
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
                { key: "createdAt", header: "Created", align: "right", render: (r) => <span className="num text-xs text-mist">{formatDateTime(r.createdAt)}</span> },
              ]}
              rows={[...reservations].sort((a, b) => b.createdAt - a.createdAt)}
              rowKey={(r) => r.id}
              empty={<p className="py-6 text-center text-xs text-mist">No reservations yet. Fund a commitment to create one.</p>}
            />
          </Panel>
        ) : null}

        {tab === "policy" ? (
          s.pools.length === 0 ? (
            <EmptyState title="No pool policies yet" note="Policy limits are enforced per pool once a pool exists." />
          ) : (
          <div className="grid gap-5 lg:grid-cols-3">
            {s.pools.map((p) => (
              <Panel key={p.id}>
                <SectionHeading title={p.name} note="Pool policy enforced by the allocation validator." />
                <KV k="Max per commitment" v={formatPct(p.policy.maxPerCommitmentBps, 1)} />
                <KV k="Max category concentration" v={formatPct(p.policy.maxCategoryConcentrationBps, 0)} />
                <KV k="Min collateral coverage" v={formatPct(p.policy.minCollateralRatioBps, 0)} />
                <KV k="Max lock period" v={`${p.policy.maxLockDays} days`} />
                <div className="mt-3">
                  <div className="label-micro mb-2">Eligible categories</div>
                  <div className="flex flex-wrap gap-1.5">
                    {p.policy.allowedCategories.map((cat) => (
                      <Badge key={cat} tone="ion">
                        {CATEGORY_LABEL[cat]}
                      </Badge>
                    ))}
                  </div>
                </div>
                <div className="mt-4">
                  <div className="label-micro mb-2">Capital concentration</div>
                  <HBars
                    rows={p.positions.map((pos) => ({
                      label: pos.providerLabel,
                      value: pos.deposited,
                      display: formatAsset(pos.deposited, p.asset, { compact: true }),
                    }))}
                    max={p.deposited}
                    unitLabel={`share of ${formatAsset(p.deposited, p.asset, { compact: true })} deposited`}
                  />
                </div>
              </Panel>
            ))}
          </div>
          )
        ) : null}
      </div>
    </div>
  );
      }}
    </ModuleFrame>
  );
}
