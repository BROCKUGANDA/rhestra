"use client";

import React, { useState } from "react";
import { ModuleFrame } from "@/components/ModuleFrame";
import {
  Badge,
  Button,
  DataTable,
  Field,
  Input,
  KV,
  Panel,
  PageHeader,
  SectionHeading,
  Select,
  Stat,
  Tabs,
} from "@/components/primitives/ui";
import { ProtocolGlyph } from "@/components/glyphs/ProtocolGlyph";
import { formatAsset, formatDateTime, formatPct, shortHash, timeAgo } from "@/lib/protocol/format";
import { TRANSITIONS, type ParamChange } from "@/lib/protocol/types";
import { useAppState } from "@/lib/client/store";

const PARAM_FIELDS: { key: string; label: string; kind: "bps" | "days" | "lovelace"; hint: string }[] = [
  { key: "settlementFeeBps", label: "Settlement fee (bps)", kind: "bps", hint: "Priority line 1 of every waterfall." },
  { key: "originationFeeBps", label: "Origination fee (bps)", kind: "bps", hint: "Charged on successfully funded commitments." },
  { key: "minCollateralRatioBps", label: "Min collateral coverage (bps)", kind: "bps", hint: "11000 = 110% of target." },
  { key: "maxFundingWindowDays", label: "Max funding window (days)", kind: "days", hint: "Ceiling enforced at publish time." },
  { key: "disputeBondLovelace", label: "Dispute bond (lovelace)", kind: "lovelace", hint: "Locked when a dispute is raised." },
];

const PERMISSIONS: { actor: string; can: string[]; cannot: string[] }[] = [
  {
    actor: "Originator",
    can: ["Publish drafts", "Publish evidence hashes", "Authorize settlement attestation (oracle-delegated)"],
    cannot: ["Execute the waterfall alone", "Withdraw provider capital", "Change protocol parameters"],
  },
  {
    actor: "Provider",
    can: ["Fund open commitments", "Reserve via pools", "Withdraw unreserved capital"],
    cannot: ["Force settlement", "Alter terms after publish", "Withdraw from funded reservations"],
  },
  {
    actor: "Settlement oracle",
    can: ["Attest authorized repayment", "Prepare settlement", "Execute the prepared waterfall once"],
    cannot: ["Create attestations without evidence", "Execute an unprepared settlement", "Authorize its own withdrawals"],
  },
  {
    actor: "Arbitrator",
    can: ["Raise disputes", "Resolve to fulfillment", "Authorize late settlement or recovery"],
    cannot: ["Override the waterfall order", "Release collateral outside the redeemer", "Cancel commitments"],
  },
  {
    actor: "Governance",
    can: ["Approve parameter changes", "Rotate adapters", "Adjust fee architecture"],
    cannot: ["Move user funds", "Edit individual commitments", "Retroactively change closed states"],
  },
  {
    actor: "AI agents (Intelligence)",
    can: ["Read state", "Explain and simulate", "Prepare unsigned transactions"],
    cannot: ["Sign transactions", "Move funds", "Invent attestations", "Override validators"],
  },
];

export function GovernanceView() {
  const { refresh, pushToast, playTone, can } = useAppState();
  const [tab, setTab] = useState("params");
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submitChange = async (param: string, kind: string) => {
    const raw = edit[param];
    if (!raw) return;
    let value = Number(raw.replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(value)) return;
    if (kind === "lovelace") value = Math.round(value * 1_000_000);
    else if (kind === "bps") value = Math.round(value);
    setBusy(true);
    try {
      const res = await fetch("/api/governance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          param,
          value,
          proposal: `Manual adjustment of ${param} via Governance Centre (simulated multi-sig)`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        pushToast({ title: "Change rejected", detail: data.message, tone: "error" });
        return;
      }
      pushToast({ title: `${param} updated`, detail: `tx ${shortHash(data.txHash)}`, tone: "success" });
      playTone("confirm");
      setEdit((m) => ({ ...m, [param]: "" }));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModuleFrame>
      {(s) => (
        <div>
          <PageHeader
            glyph={<ProtocolGlyph name="governance" size={22} />}
            module="Governance Centre"
            title="Protocol configuration, permissions and change history"
            lede="Parameters live behind the configuration validator: changes require an approved proposal and are recorded on-chain with the executing transaction. The interface only ever reads and requests."
          />

          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Parameter version" value={`v${s.params.version}`} sub={`Updated ${timeAgo(s.params.updatedAt)}`} tone="violet" />
            <Stat label="Settlement fee" value={formatPct(s.params.settlementFeeBps, 2)} sub="Per waterfall execution" tone="ion" />
            <Stat label="Min collateral" value={formatPct(s.params.minCollateralRatioBps, 0)} sub="Of commitment target" tone="glacier" />
            <Stat label="Dispute bond" value={formatAsset(s.params.disputeBondLovelace, "ada", { compact: true })} sub="Locked on dispute" tone="solar" />
          </div>

          <div className="mt-6">
            <Tabs
              active={tab}
              onChange={setTab}
              tabs={[
                { id: "params", label: "Parameters" },
                { id: "history", label: "Change history", count: s.params.history.length },
                { id: "permissions", label: "Permissions matrix" },
                { id: "machine", label: "State machine" },
              ]}
            />
          </div>

          <div className="mt-6">
            {tab === "params" ? (
              <Panel>
                <SectionHeading title="Live parameters" note="Editing submits a governance request; the simulated multi-sig approves immediately in this demo, and the change is recorded in history." />
                <div className="grid gap-4 lg:grid-cols-2">
                  {PARAM_FIELDS.map((f) => (
                    <div key={f.key} className="rounded-card border border-hairline bg-alloy/20 p-4">
                      <div className="flex items-baseline justify-between">
                        <span className="text-[13px] font-medium text-porcelain">{f.label}</span>
                        <span className="num text-[13px] text-ion">
                          {f.kind === "lovelace"
                            ? formatAsset(s.params[f.key as keyof typeof s.params] as number, "ada")
                            : f.kind === "days"
                              ? `${s.params[f.key as keyof typeof s.params]} days`
                              : formatPct(s.params[f.key as keyof typeof s.params] as number, 2)}
                        </span>
                      </div>
                      <p className="mt-1 text-2xs text-mist">{f.hint}</p>
                      <div className="mt-3 flex gap-2">
                        <Input
                          inputMode="decimal"
                          placeholder={f.kind === "lovelace" ? "ADA amount" : "new value"}
                          value={edit[f.key] ?? ""}
                          onChange={(e) => setEdit((m) => ({ ...m, [f.key]: e.target.value }))}
                        />
                        <Button size="sm" variant="primary" disabled={!can("governance_update")} title={can("governance_update") ? undefined : "Requires governance role"} loading={busy} onClick={() => void submitChange(f.key, f.kind)}>
                          Propose
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-4">
                  <KV k="Protocol treasury" v={s.params.treasuryAddress} />
                  <KV k="Max funding window" v={`${s.params.maxFundingWindowDays} days`} />
                  <KV k="Minimum commitment" v={formatAsset(s.params.minCommitmentLovelace, "ada")} />
                </div>
              </Panel>
            ) : null}

            {tab === "history" ? (
              <Panel>
                <SectionHeading title="Approved changes" note="Every change carries its proposal, approver and transaction reference." />
                <DataTable<ParamChange>
                  columns={[
                    { key: "id", header: "Change", render: (p) => <span className="num text-xs">{p.id}</span> },
                    { key: "param", header: "Parameter", render: (p) => <span className="num text-xs text-porcelain">{p.param}</span> },
                    { key: "delta", header: "From → To", render: (p) => (
                      <span className="num text-xs text-mist">
                        {p.from} <span className="text-ion">→</span> <span className="text-glacier">{p.to}</span>
                      </span>
                    ) },
                    { key: "proposal", header: "Proposal" },
                    { key: "approvedBy", header: "Approved by", render: (p) => <span className="text-xs text-mist">{p.approvedBy}</span> },
                    { key: "tx", header: "Tx", render: (p) => <span className="num text-xs">{shortHash(p.txHash)}</span> },
                    { key: "at", header: "When", align: "right", render: (p) => <span className="num text-xs">{formatDateTime(p.at)}</span> },
                  ]}
                  rows={s.params.history}
                  rowKey={(p) => p.id}
                  empty={<p className="py-6 text-center text-xs text-mist">No parameter changes recorded yet.</p>}
                />
              </Panel>
            ) : null}

            {tab === "permissions" ? (
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {PERMISSIONS.map((p) => (
                  <Panel key={p.actor} className="!p-4">
                    <div className="flex items-center justify-between">
                      <h3 className="font-display text-[14px] font-semibold text-porcelain">{p.actor}</h3>
                      <Badge tone={p.actor.startsWith("AI") ? "violet" : "ion"}>
                        {p.actor.startsWith("AI") ? "read-only" : "scoped"}
                      </Badge>
                    </div>
                    <div className="mt-3 space-y-1.5">
                      {p.can.map((c) => (
                        <div key={c} className="flex items-start gap-2 text-xs text-porcelain">
                          <span className="mt-[3px] text-glacier">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M4 12.5 9.5 18 20 6.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                          </span>
                          {c}
                        </div>
                      ))}
                      {p.cannot.map((c) => (
                        <div key={c} className="flex items-start gap-2 text-xs text-mist">
                          <span className="mt-[3px] text-ember">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" /></svg>
                          </span>
                          {c}
                        </div>
                      ))}
                    </div>
                  </Panel>
                ))}
              </div>
            ) : null}

            {tab === "machine" ? (
              <Panel>
                <SectionHeading title="Validator-enforced transitions" note="The same table the Developer Gateway exposes; repeated here because authority lives here." />
                <div className="space-y-1.5">
                  {TRANSITIONS.map((t, i) => (
                    <div key={i} className="rounded-card border border-hairline bg-alloy/20 px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="num text-porcelain">{t.from.replace("_", " ")}</span>
                        <svg width="20" height="10" viewBox="0 0 20 10"><path d="M2 5 H14 M12 2.5 L15.5 5 L12 7.5" stroke="#6DE3FF" strokeWidth="1.3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
                        <span className="num text-porcelain">{t.to.replace("_", " ")}</span>
                        <span className="num rounded border border-hairline bg-alloy/50 px-1.5 py-0.5 text-2xs text-ion">{t.actor.replace("_", " ")}</span>
                        <span className="num rounded border border-violet-singularity/30 bg-violet-singularity/10 px-1.5 py-0.5 text-2xs text-violet-singularity">{t.redeemer}</span>
                      </div>
                      <p className="mt-1.5 text-2xs leading-relaxed text-mist">{t.guard}</p>
                    </div>
                  ))}
                </div>
              </Panel>
            ) : null}
          </div>
        </div>
      )}
    </ModuleFrame>
  );
}
