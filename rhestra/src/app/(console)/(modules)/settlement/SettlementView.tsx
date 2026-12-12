"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ModuleFrame, callCommitmentAction } from "@/components/ModuleFrame";
import {
  Badge,
  Button,
  EmptyState,
  KV,
  Panel,
  PageHeader,
  SectionHeading,
  Stat,
  Tabs,
} from "@/components/primitives/ui";
import { FlowDiagram, FailureStrip, StateStrip, WaterfallView } from "@/components/charts/instruments";
import { ProtocolGlyph } from "@/components/glyphs/ProtocolGlyph";
import { FeedRow } from "@/components/primitives/ToastHost";
import { formatAsset, formatPct, shortHash, STATUS_META, timeAgo } from "@/lib/protocol/format";
import type { Commitment, Reservation } from "@/lib/protocol/types";
import { useAppState } from "@/lib/client/store";
import { buildSettlementReceipt } from "@/lib/client/settlement-receipt";

export function SettlementView() {
  const { pushToast, playTone, buzz, refresh, can } = useAppState();
  const [tab, setTab] = useState("queue");
  const [runnerId, setRunnerId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [wf, setWf] = useState<Record<string, { lines: { rank: number; toLabel: string; role: string; amount: number; note: string }[]; asset: Commitment["asset"]; inputAmount: number; conservation: { input: number; allocated: number; difference: number }; shortfall: boolean }>>({});
  const [receiptAt, setReceiptAt] = useState<number | null>(null);

  useEffect(() => {
    setReceiptAt(null);
  }, [runnerId]);

  const printReceipt = useCallback(() => {
    setReceiptAt(Date.now());
    window.setTimeout(() => window.print(), 50);
  }, []);

  const act = useCallback(
    async (id: string, action: string, payload: Record<string, unknown> = {}, tone: "confirm" | "settlement" | "warning" = "confirm") => {
      setBusy(id + action);
      const result = await callCommitmentAction(id, action, payload);
      setBusy(null);
      if (result.ok) {
        pushToast({ title: result.message, detail: result.txHash ? `tx ${shortHash(result.txHash)}` : undefined, tone: "success" });
        playTone(tone === "warning" ? "warning" : action === "settle_execute" ? "settlement" : "confirm");
        buzz();
        await refresh();
      } else {
        pushToast({ title: "Validator rejected", detail: result.message, tone: "error" });
        playTone("warning");
      }
    },
    [pushToast, playTone, buzz, refresh]
  );

  const prepareWaterfall = useCallback(
    async (c: Commitment, reservations: Reservation[]) => {
      const active = reservations.filter((r) => r.commitmentId === c.id && r.status === "active");
      const principal = active.reduce((x, r) => x + r.amount, 0);
      const yieldDue = active.reduce((x, r) => x + Math.floor((r.amount * r.yieldBps) / 10_000), 0);
      const res = await fetch("/api/waterfall", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commitmentId: c.id, input: principal + yieldDue }),
      });
      const data = await res.json();
      if (data.waterfall) {
        setWf((m) => ({ ...m, [c.id]: data.waterfall }));
        setRunnerId(c.id);
      } else {
        pushToast({ title: "Waterfall preview failed", detail: data.message, tone: "error" });
      }
    },
    [pushToast]
  );

  return (
    <ModuleFrame>
      {(s) => {
        const commitById = new Map<string, Commitment>(s.commitments.map((c) => [c.id, c]));
        const funded = s.commitments.filter((c) => ["funded", "settling"].includes(c.status));
        const failing = s.commitments.filter((c) => ["expired", "disputed", "recovery"].includes(c.status));
        const settledHistory = s.commitments
          .filter((c) => ["settled", "refunded"].includes(c.status))
          .sort((a, b) => (b.settledAt ?? b.closedAt ?? 0) - (a.settledAt ?? a.closedAt ?? 0));
        const runner = runnerId ? commitById.get(runnerId) ?? null : null;
        const receipt = runner && receiptAt ? buildSettlementReceipt(runner, wf[runner.id] ?? null, receiptAt) : null;

        return (
          <>
          <div className="rhestra-screen">
            <PageHeader
              glyph={<ProtocolGlyph name="settlement" size={22} />}
              module="Settlement Network"
              title="Deterministic repayment, expiry and recovery"
              lede="Journey C verifies authorized repayment conditions and executes the waterfall; Journey D preserves claims and permits only authorized dispute or recovery transitions. Every distribution is validated for exact asset conservation."
            />

            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Stat label="Settlement queue" value={`${funded.length}`} sub="Funded commitments awaiting repayment" tone="solar" />
              <Stat label="In recovery path" value={`${failing.length}`} sub="Expired, disputed or in recovery" tone="ember" />
              <Stat label="Settled (all time)" value={`${s.commitments.filter((c) => c.status === "settled").length}`} sub="Waterfall executions" tone="glacier" />
              <Stat label="Settlement fee rate" value={formatPct(s.params.settlementFeeBps, 2)} sub="Priority line 1 of every waterfall" tone="mist" />
            </div>

            <div className="mt-6">
              <Tabs
                active={tab}
                onChange={setTab}
                tabs={[
                  { id: "queue", label: "Settlement queue", count: funded.length },
                  { id: "failure", label: "Failure paths", count: failing.length },
                  { id: "history", label: "Settlement log", count: settledHistory.length },
                ]}
              />
            </div>

            <div className="mt-6 space-y-5">
              {tab === "queue" ? (
                funded.length === 0 ? (
                  <EmptyState
                    glyph={<ProtocolGlyph name="settlement" size={28} />}
                    title="Nothing awaiting settlement"
                    note="When a commitment reaches fully-funded status and the settlement oracle attests repayment, it appears here ready for the waterfall."
                  />
                ) : (
                  funded.map((c) => {
                    const auth = c.attestations.find((a) => a.subject === "repayment_authorized" && a.status === "attested");
                    const days = Math.round((c.maturityAt - Date.now()) / 86_400_000);
                    return (
                      <Panel key={c.id}>
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="num text-2xs text-mist">{c.id}</span>
                              <Badge tone={STATUS_META[c.status].tone}>{STATUS_META[c.status].label}</Badge>
                              {auth ? <Badge tone="glacier">Repayment attested</Badge> : <Badge tone="solar">Awaiting attestation</Badge>}
                            </div>
                            <h3 className="mt-2 font-display text-[15px] font-semibold text-porcelain">{c.title}</h3>
                            <div className="text-xs text-mist">{c.orgName} · matures {days >= 0 ? `in ${days}d` : `${-days}d late`}</div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button size="sm" variant="secondary" onClick={() => void prepareWaterfall(c, s.reservations)}>
                              Inspect waterfall
                            </Button>
                            {!auth ? (
                              <Button size="sm" variant="secondary" disabled={!can("attest_repayment")} title={can("attest_repayment") ? undefined : "Requires settlement oracle role"}
                              loading={busy === c.id + "attest_repayment"} onClick={() => void act(c.id, "attest_repayment", { note: "Repayment authorized via settlement oracle demo control." })}>
                                Attest repayment
                              </Button>
                            ) : null}
                            {c.status === "funded" ? (
                              <Button size="sm" variant="primary" disabled={!can("settle_prepare")} title={can("settle_prepare") ? undefined : "Requires settlement oracle role"}
                                loading={busy === c.id + "settle_prepare"} onClick={() => void act(c.id, "settle_prepare", { repaymentInput: Math.round(c.fundedAmount * 1.05) }, "settlement")}>
                                Prepare settlement
                              </Button>
                            ) : (
                              <Button size="sm" variant="primary" disabled={!can("settle_execute")} title={can("settle_execute") ? undefined : "Requires settlement oracle role"}
                                loading={busy === c.id + "settle_execute"} onClick={() => void act(c.id, "settle_execute", {}, "settlement")}>
                                Execute waterfall
                              </Button>
                            )}
                          </div>
                        </div>
                        <div className="mt-4 overflow-x-auto pb-1">
                          <StateStrip current={c.status} />
                        </div>
                        <div className="mt-4">
                          <FlowDiagram
                            stages={[
                              { label: "Funded capital", amount: formatAsset(c.fundedAmount, c.asset, { compact: true }), tone: "violet" },
                              { label: "Repayment input", amount: auth ? "authorized" : "pending attestation", tone: "ion" },
                              { label: "Waterfall", amount: `${c.settlementNonce ? "nonce locked" : "not prepared"}`, tone: "solar" },
                              { label: "Providers", amount: formatAsset(c.fundedAmount, c.asset, { compact: true }), tone: "glacier" },
                              { label: "Collateral release", amount: formatAsset(c.collateral.postedAmount, c.collateral.postedAsset, { compact: true }), tone: "glacier" },
                            ]}
                          />
                        </div>
                      </Panel>
                    );
                  })
                )
              ) : null}

              {tab === "failure" ? (
                failing.length === 0 ? (
                  <EmptyState
                    glyph={<ProtocolGlyph name="risk" size={28} />}
                    title="No commitments in the failure path"
                    note="Expired, disputed and recovering commitments appear here with their authorized transitions only."
                  />
                ) : (
                  failing.map((c) => (
                    <Panel key={c.id}>
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="num text-2xs text-mist">{c.id}</span>
                            <Badge tone={STATUS_META[c.status].tone}>{STATUS_META[c.status].label}</Badge>
                          </div>
                          <h3 className="mt-2 font-display text-[15px] font-semibold text-porcelain">{c.title}</h3>
                          <div className="text-xs text-mist">{c.orgName}</div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {c.status === "expired" ? (
                            <>
                              <Button size="sm" variant="secondary" disabled={!can("dispute")} title={can("dispute") ? undefined : "Requires arbitrator role"}
                                loading={busy === c.id + "dispute"} onClick={() => void act(c.id, "dispute", { note: "Dispute raised from Settlement Network demo control." })}>
                                Raise dispute (bond {formatAsset(s.params.disputeBondLovelace, "ada", { compact: true })})
                              </Button>
                              <Button size="sm" variant="secondary" disabled={!can("late_settlement")} title={can("late_settlement") ? undefined : "Requires arbitrator role"}
                                loading={busy === c.id + "late_settlement"} onClick={() => void act(c.id, "late_settlement")}>
                                Authorize late settlement
                              </Button>
                            </>
                          ) : null}
                          {c.status === "disputed" ? (
                            <>
                              <Button size="sm" variant="primary" disabled={!can("resolve_fulfillment")} title={can("resolve_fulfillment") ? undefined : "Requires arbitrator role"}
                                loading={busy === c.id + "resolve_fulfillment"} onClick={() => void act(c.id, "resolve_fulfillment")}>
                                Resolve to fulfillment
                              </Button>
                              <Button size="sm" variant="danger" disabled={!can("recover")} title={can("recover") ? undefined : "Requires arbitrator role"}
                                loading={busy === c.id + "recover"} onClick={() => void act(c.id, "recover")}>
                                Authorize recovery
                              </Button>
                            </>
                          ) : null}
                          {c.status === "recovery" ? (
                            <Button size="sm" variant="primary" disabled={!can("refund")} title={can("refund") ? undefined : "Requires arbitrator role"}
                                loading={busy === c.id + "refund"} onClick={() => void act(c.id, "refund", {}, "settlement")}>
                              Execute pro-rata refund
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      <div className="mt-4 overflow-x-auto pb-1">
                        <FailureStrip current={c.status} />
                      </div>
                      <div className="mt-4 grid gap-3 sm:grid-cols-3">
                        <KV k="Funded capital" v={formatAsset(c.fundedAmount, c.asset, { compact: true })} />
                        <KV k="Collateral posted" v={formatAsset(c.collateral.postedAmount, c.collateral.postedAsset, { compact: true })} />
                        <KV k="Returned so far" v={formatAsset(c.returnedAmount, c.asset, { compact: true })} />
                      </div>
                      <p className="mt-3 text-xs leading-relaxed text-mist">
                        The validator prevents unauthorized withdrawal, preserves outstanding claims,
                        and exposes loss allocation transparently. Only the transitions above are
                        permitted from this state.
                      </p>
                    </Panel>
                  ))
                )
              ) : null}

              {tab === "history" ? (
                <div className="grid gap-5 lg:grid-cols-[1fr_1.2fr]">
                  <Panel>
                    <SectionHeading title="Closed commitments" note="Settled and refunded, newest first." />
                    <div className="space-y-2">
                      {settledHistory.map((c) => (
                        <button
                          key={c.id}
                          onClick={() => setRunnerId(c.id)}
                          className="flex w-full items-center justify-between gap-3 rounded-card border border-hairline bg-alloy/20 px-3.5 py-2.5 text-left hover:bg-alloy/45"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="num text-2xs text-mist">{c.id}</span>
                              <Badge tone={STATUS_META[c.status].tone}>{STATUS_META[c.status].label}</Badge>
                            </div>
                            <div className="truncate text-[13px] text-porcelain">{c.title}</div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className="num text-xs text-glacier">{formatAsset(c.returnedAmount, c.asset, { compact: true })}</div>
                            <div className="text-2xs text-mist">{timeAgo(c.settledAt ?? c.closedAt ?? c.createdAt)}</div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </Panel>
                  <Panel>
                    <SectionHeading title="Protocol events" note="Auditable settlement record; every event carries a type and a state change." />
                    <div className="max-h-[420px] overflow-y-auto pr-1">
                      {s.events
                        .filter((e) => e.type.startsWith("settlement") || e.type.startsWith("refund") || e.type.startsWith("recovery") || e.type.startsWith("maturity") || e.type.startsWith("dispute"))
                        .map((e) => (
                          <FeedRow key={e.id} event={e} />
                        ))}
                    </div>
                  </Panel>
                </div>
              ) : null}

              {runner ? (
                <Panel>
                  <SectionHeading
                    title={`Waterfall · ${runner.id}`}
                    note="Recomputed from live reservations. Execute only from the queue - this is a read-only inspection."
                    action={
                      <>
                        <Button size="sm" variant="secondary" onClick={printReceipt}>
                          Print receipt
                        </Button>{" "}
                        <Button size="sm" variant="ghost" onClick={() => setRunnerId(null)}>
                          Close
                        </Button>
                      </>
                    }
                  />
                  {wf[runner.id] ? (
                    <WaterfallView
                      lines={wf[runner.id].lines}
                      asset={wf[runner.id].asset}
                      inputAmount={wf[runner.id].inputAmount}
                      conservation={wf[runner.id].conservation}
                    />
                  ) : (
                    <p className="text-xs text-mist">Loading waterfall…</p>
                  )}
                </Panel>
              ) : null}
            </div>
          </div>
          {receipt ? (
            <section className="rhestra-print-receipt hidden print:block" aria-label="Settlement receipt (print)">
              <div style={{ borderBottom: "2px solid #111318", paddingBottom: 8, marginBottom: 12 }}>
                <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: 2 }}>{receipt.header}</div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{receipt.title}</div>
                <div>Generated {receipt.generatedAtLabel}</div>
              </div>
              <h3 style={{ fontSize: 13, fontWeight: 700, margin: "12px 0 6px" }}>Commitment summary</h3>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <tbody>
                  {receipt.summary.map((r) => (
                    <tr key={r.key}>
                      <td style={{ border: "1px solid #ccc", padding: "4px 8px", fontWeight: 600, width: "38%" }}>{r.key}</td>
                      <td style={{ border: "1px solid #ccc", padding: "4px 8px" }}>{r.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h3 style={{ fontSize: 13, fontWeight: 700, margin: "16px 0 6px" }}>Settlement waterfall</h3>
              {receipt.waterfall ? (
                <>
                  <div>Repayment input: {receipt.waterfall.inputLabel}{receipt.waterfall.shortfall ? " · shortfall" : ""}</div>
                  {receipt.waterfall.conservationLabel ? <div>{receipt.waterfall.conservationLabel}</div> : null}
                  <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 6 }}>
                    <thead>
                      <tr>
                        <th style={{ border: "1px solid #ccc", padding: "4px 8px", textAlign: "left" }}>Rank</th>
                        <th style={{ border: "1px solid #ccc", padding: "4px 8px", textAlign: "left" }}>Recipient</th>
                        <th style={{ border: "1px solid #ccc", padding: "4px 8px", textAlign: "left" }}>Role</th>
                        <th style={{ border: "1px solid #ccc", padding: "4px 8px", textAlign: "left" }}>Amount</th>
                        <th style={{ border: "1px solid #ccc", padding: "4px 8px", textAlign: "left" }}>Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {receipt.waterfall.lines.map((l) => (
                        <tr key={l.rank}>
                          <td style={{ border: "1px solid #ccc", padding: "4px 8px" }}>{l.rank}</td>
                          <td style={{ border: "1px solid #ccc", padding: "4px 8px" }}>{l.toLabel}</td>
                          <td style={{ border: "1px solid #ccc", padding: "4px 8px" }}>{l.role}</td>
                          <td style={{ border: "1px solid #ccc", padding: "4px 8px" }}>{l.amountLabel}</td>
                          <td style={{ border: "1px solid #ccc", padding: "4px 8px" }}>{l.note}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              ) : (
                <div>No waterfall lines were loaded for this receipt. Open “Inspect waterfall” and try again.</div>
              )}
              <h3 style={{ fontSize: 13, fontWeight: 700, margin: "16px 0 6px" }}>Transaction hashes</h3>
              {receipt.txHashes.length > 0 ? (
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <tbody>
                    {receipt.txHashes.map((t, i) => (
                      <tr key={`${t.txHash}-${i}`}>
                        <td style={{ border: "1px solid #ccc", padding: "4px 8px", fontWeight: 600 }}>{t.purpose}</td>
                        <td style={{ border: "1px solid #ccc", padding: "4px 8px", wordBreak: "break-all" }}>{t.txHash}</td>
                        <td style={{ border: "1px solid #ccc", padding: "4px 8px" }}>{t.atLabel}</td>
                        <td style={{ border: "1px solid #ccc", padding: "4px 8px" }}>{t.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div>No transaction hashes recorded for this commitment.</div>
              )}
              <p style={{ marginTop: 16, fontSize: 11 }}>{receipt.footer}</p>
            </section>
          ) : null}
          </>
        );
      }}
    </ModuleFrame>
  );
}
