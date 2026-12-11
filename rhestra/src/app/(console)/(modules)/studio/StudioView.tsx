"use client";

import React, { useCallback, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { ModuleFrame } from "@/components/ModuleFrame";
import { CommitmentDetailDrawer } from "@/components/CommitmentDetail";
import {
  Badge,
  Button,
  Field,
  Input,
  KV,
  Panel,
  PageHeader,
  Select,
  SectionHeading,
  TextArea,
} from "@/components/primitives/ui";
import { WaterfallView } from "@/components/charts/instruments";
import { ProtocolGlyph, type GlyphName } from "@/components/glyphs/ProtocolGlyph";
import { formatAsset, formatPct, shortHash, STATUS_META } from "@/lib/protocol/format";
import {
  ASSETS,
  CATEGORY_LABEL,
  type AssetId,
  type CommitmentCategory,
  type RiskCategory,
} from "@/lib/protocol/types";
import { useAppState } from "@/lib/client/store";

const STEPS: { id: string; label: string; glyph: GlyphName }[] = [
  { id: "type", label: "Obligation type", glyph: "commitment" },
  { id: "terms", label: "Terms", glyph: "evidence" },
  { id: "window", label: "Timing", glyph: "treasury" },
  { id: "collateral", label: "Collateral", glyph: "collateral" },
  { id: "evidence", label: "Evidence", glyph: "evidence" },
  { id: "graph", label: "Dependencies", glyph: "graph" },
  { id: "simulate", label: "Simulation", glyph: "settlement" },
  { id: "review", label: "Review", glyph: "governance" },
  { id: "sign", label: "Sign & publish", glyph: "funding" },
];

interface Draft {
  orgId: string;
  category: CommitmentCategory;
  title: string;
  description: string;
  asset: AssetId;
  targetAmountAda: string;
  riskCategory: RiskCategory;
  maturityDays: string;
  windowOpenDays: string;
  windowCloseDays: string;
  beneficiaryLabel: string;
  beneficiaryAddress: string;
  collateralRatio: string;
  yieldBps: string;
  evidenceLabel: string;
  evidenceHash: string;
  evidenceSize: number;
  evidenceType: string;
  disclosedTo: "public" | "counterparties";
  dependsOn: string[];
}

const initialDraft: Draft = {
  orgId: "org_kilifi",
  category: "renewable_energy",
  title: "",
  description: "",
  asset: "ada",
  targetAmountAda: "",
  riskCategory: "low",
  maturityDays: "30",
  windowOpenDays: "1",
  windowCloseDays: "14",
  beneficiaryLabel: "",
  beneficiaryAddress: "",
  collateralRatio: "110",
  yieldBps: "520",
  evidenceLabel: "",
  evidenceHash: "",
  evidenceSize: 0,
  evidenceType: "application/pdf",
  disclosedTo: "counterparties",
  dependsOn: [],
};

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function StudioView() {
  const { refresh, pushToast, wallet, simulate, playTone, buzz } = useAppState();
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Draft>(initialDraft);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [wfPreview, setWfPreview] = useState<{ lines: { rank: number; toLabel: string; role: string; amount: number; note: string }[]; asset: AssetId; inputAmount: number; conservation: { input: number; allocated: number; difference: number } } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const set = useCallback(<K extends keyof Draft>(k: K, v: Draft[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
  }, []);

  const targetUnits = useMemo(
    () => Math.round(Number(draft.targetAmountAda || 0) * 1_000_000),
    [draft.targetAmountAda]
  );
  const collateralUnits = useMemo(
    () => Math.round((targetUnits * Number(draft.collateralRatio || 0)) / 100),
    [targetUnits, draft.collateralRatio]
  );

  const canAdvance = useMemo(() => {
    switch (STEPS[step].id) {
      case "type":
        return Boolean(draft.orgId);
      case "terms":
        return draft.title.trim().length >= 6 && targetUnits > 0;
      case "window":
        return Number(draft.maturityDays) > Number(draft.windowCloseDays);
      case "collateral":
        return Number(draft.collateralRatio) >= 100;
      case "evidence":
        return Boolean(draft.evidenceHash);
      default:
        return true;
    }
  }, [step, draft, targetUnits]);

  /* Step 8: deterministic simulation of the settlement waterfall at target. */
  const simulateSettlement = useCallback(async () => {
    // Client-side deterministic preview mirroring the engine's order.
    const principal = targetUnits;
    const yieldDue = Math.floor((principal * Number(draft.yieldBps || 0)) / 10_000);
    const input = principal + yieldDue;
    const fee = Math.floor((input * 25) / 10_000);
    let remaining = input - fee;
    const lines: { rank: number; toLabel: string; role: string; amount: number; note: string }[] = [];
    lines.push({ rank: 1, toLabel: "Protocol treasury", role: "protocol_fee", amount: fee, note: "Settlement fee 25 bps" });
    lines.push({ rank: 2, toLabel: "Providers (pro rata)", role: "provider_principal", amount: principal, note: "Principal repayment" });
    remaining -= principal;
    lines.push({ rank: 3, toLabel: "Providers (pro rata)", role: "provider_yield", amount: yieldDue, note: `Yield ${draft.yieldBps} bps` });
    remaining -= yieldDue;
    lines.push({ rank: 4, toLabel: "Originator", role: "collateral_release", amount: collateralUnits, note: "Collateral released" });
    lines.push({ rank: 5, toLabel: "Originator", role: "originator_remainder", amount: Math.max(0, remaining), note: "Residual" });
    setWfPreview({
      lines,
      asset: draft.asset,
      inputAmount: input,
      conservation: { input, allocated: lines.reduce((s, l) => s + l.amount, 0), difference: input - lines.reduce((s, l) => s + l.amount, 0) },
    });
  }, [targetUnits, draft.yieldBps, draft.asset, collateralUnits]);

  /* Step 9: create the draft on the server. */
  const createDraft = useCallback(async () => {
    const res = await fetch("/api/commitments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId: draft.orgId,
        title: draft.title,
        description: draft.description,
        category: draft.category,
        asset: draft.asset,
        targetAmount: targetUnits,
        riskCategory: draft.riskCategory,
        maturityAt: Date.now() + Number(draft.maturityDays) * 86_400_000,
        fundingWindow: {
          opensAt: Date.now() + Number(draft.windowOpenDays) * 86_400_000,
          closesAt: Date.now() + Number(draft.windowCloseDays) * 86_400_000,
        },
        beneficiary: {
          label: draft.beneficiaryLabel || "Beneficiary",
          address: draft.beneficiaryAddress || "addr_test1qzbeneficiary0000",
        },
        collateralAmount: collateralUnits,
        requiredRatioBps: Math.round(Number(draft.collateralRatio) * 100),
        fees: { originationBps: 40, settlementBps: 25, providerYieldBps: Number(draft.yieldBps) },
        graph: { dependsOn: draft.dependsOn, blocks: [] },
      }),
    });
    const data = await res.json();
    setCreatedId(data.commitment.id);
    pushToast({ title: `Draft ${data.commitment.id} created`, detail: "Evidence hash and collateral lock happen before publishing.", tone: "success" });
    playTone("confirm");
    buzz();
    await refresh();
  }, [draft, targetUnits, collateralUnits, pushToast, playTone, buzz, refresh]);

  /* Step 10: publish evidence hash + sign & publish through the wallet. */
  const signAndPublish = useCallback(async () => {
    if (!createdId) return;
    if (!wallet || wallet.networkId !== 0) {
      pushToast({ title: "Connect a preprod wallet to sign", tone: "attention" });
      return;
    }
    setPublishing(true);
    try {
      // 1. Sign the collateral lock + publish tx in the wallet adapter.
      const signRes = await fetch("/api/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sign",
          simulate,
          amountLovelace: Math.min(collateralUnits, 200_000_000),
          purpose: `publish:${createdId}`,
        }),
      });
      const signData = await signRes.json();
      if (!signRes.ok) {
        pushToast({ title: "Transaction not signed", detail: signData.message, tone: "error" });
        playTone("warning");
        return;
      }
      // 2. Publish the evidence hash on-chain.
      if (draft.evidenceHash) {
        await fetch(`/api/commitments/${createdId}/actions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "publish_evidence",
            label: draft.evidenceLabel || "Supporting document",
            content: draft.evidenceHash,
            sha256: draft.evidenceHash,
            contentType: draft.evidenceType,
            sizeBytes: draft.evidenceSize,
            disclosedTo: draft.disclosedTo,
          }),
        });
      }
      // 3. Publish the commitment.
      const pub = await fetch(`/api/commitments/${createdId}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "publish", address: wallet.address }),
      });
      const pubData = await pub.json();
      if (!pub.ok) {
        pushToast({ title: "Publish rejected", detail: pubData.message, tone: "error" });
        playTone("warning");
        return;
      }
      pushToast({ title: pubData.message, detail: `tx ${shortHash(signData.txHash)}`, tone: "success" });
      playTone("settlement");
      buzz();
      await refresh();
      setStep(STEPS.length); // monitor state
    } finally {
      setPublishing(false);
    }
  }, [createdId, wallet, simulate, collateralUnits, draft, pushToast, playTone, buzz, refresh]);

  const orgs = [
    { id: "org_kilifi", name: "Kilifi Solar Collective" },
    { id: "org_solara", name: "Solara Grid Works" },
    { id: "org_amani", name: "Amani Foods Ltd" },
    { id: "org_horizon", name: "Horizon Ledger Studio" },
  ];

  return (
    <ModuleFrame>
      {(s) => {
        const orgDrafts = s.commitments.filter(
          (c) => c.status === "draft" && draft.orgId && c.orgId === draft.orgId
        );
        const myOrg = orgs.find((o) => o.id === draft.orgId);
        const orgCommitments = s.commitments.filter((c) => c.orgId === draft.orgId && !["draft"].includes(c.status));
        return (
          <div>
            <PageHeader
              glyph={<ProtocolGlyph name="commitment" size={22} />}
              module="Commitment Studio"
              title="Configure an obligation the protocol can enforce"
              lede="Journey A: define terms, lock collateral, publish evidence hashes, simulate the settlement waterfall, then sign the publishing transaction. Nothing goes on-chain until you authorize it."
            />

            <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
              {/* Stepper */}
              <Panel padding={false} className="h-fit">
                <div className="border-b border-hairline px-4 py-3">
                  <div className="label-micro">Creation sequence</div>
                </div>
                <div className="p-2">
                  {STEPS.map((st, i) => {
                    const done = i < step;
                    const active = i === step;
                    return (
                      <button
                        key={st.id}
                        onClick={() => i <= step && setStep(i)}
                        disabled={i > step}
                        className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] transition-colors duration-micro ${
                          active
                            ? "bg-violet-singularity/12 text-porcelain"
                            : done
                              ? "text-mist hover:text-porcelain"
                              : "text-mist/50"
                        }`}
                      >
                        <span
                          className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border text-2xs ${
                            active
                              ? "border-violet-singularity/60 text-violet-singularity"
                              : done
                                ? "border-glacier/50 text-glacier"
                                : "border-hairline text-mist/60"
                          }`}
                        >
                          {done ? "✓" : i + 1}
                        </span>
                        <span className={active ? "text-violet-singularity" : ""}>
                          <ProtocolGlyph name={st.glyph} size={15} />
                        </span>
                        {st.label}
                      </button>
                    );
                  })}
                </div>
                {step >= STEPS.length ? (
                  <div className="border-t border-hairline px-4 py-3 text-xs text-glacier">
                    Published. Monitor funding below.
                  </div>
                ) : null}
              </Panel>

              {/* Step content */}
              <div className="space-y-5">
                {step === 0 ? (
                  <Panel>
                    <SectionHeading title="Who owns this obligation, and what kind is it?" note="Organizations workspace: commitments belong to an organizational identity, not to a chat window." />
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="Organization workspace" required>
                        <Select value={draft.orgId} onChange={(e) => set("orgId", e.target.value)}>
                          {orgs.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Obligation type" required>
                        <Select value={draft.category} onChange={(e) => set("category", e.target.value as CommitmentCategory)}>
                          {(Object.keys(CATEGORY_LABEL) as CommitmentCategory[]).map((k) => (
                            <option key={k} value={k}>
                              {CATEGORY_LABEL[k]}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </div>
                    <div className="mt-4 rounded-card border border-hairline bg-alloy/25 px-4 py-3 text-xs leading-relaxed text-mist">
                      The obligation type determines which pools are eligible, the concentration
                      limits that apply, and the settlement conditions reviewers expect to see.
                    </div>
                  </Panel>
                ) : null}

                {step === 1 ? (
                  <Panel>
                    <SectionHeading title="Terms" note="Amounts are integers on-chain: the studio converts your display units to base units." />
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="Title" required>
                        <Input value={draft.title} onChange={(e) => set("title", e.target.value)} placeholder="Solar pump shipment settlement" />
                      </Field>
                      <div className="grid grid-cols-2 gap-4">
                        <Field label="Asset" required>
                          <Select value={draft.asset} onChange={(e) => set("asset", e.target.value as AssetId)}>
                            {(Object.keys(ASSETS) as AssetId[]).map((a) => (
                              <option key={a} value={a}>
                                {ASSETS[a].symbol}
                              </option>
                            ))}
                          </Select>
                        </Field>
                        <Field label={`Target (${draft.asset === "ada" ? "ADA" : "tUSDM"})`} required>
                          <Input inputMode="decimal" value={draft.targetAmountAda} onChange={(e) => set("targetAmountAda", e.target.value.replace(/[^0-9.]/g, ""))} placeholder="68000" />
                        </Field>
                      </div>
                      <Field label="Description">
                        <TextArea value={draft.description} onChange={(e) => set("description", e.target.value)} placeholder="What the obligation settles, and where repayment comes from." />
                      </Field>
                      <Field label="Risk category" hint="Self-declared band; the Risk Observatory recomputes from collateral and maturity.">
                        <Select value={draft.riskCategory} onChange={(e) => set("riskCategory", e.target.value as RiskCategory)}>
                          <option value="minimal">Minimal</option>
                          <option value="low">Low</option>
                          <option value="moderate">Moderate</option>
                          <option value="elevated">Elevated</option>
                        </Select>
                      </Field>
                      <Field label="Provider yield (bps)" hint="1,000 bps = 10% over the lock period.">
                        <Input inputMode="numeric" value={draft.yieldBps} onChange={(e) => set("yieldBps", e.target.value.replace(/[^0-9]/g, ""))} />
                      </Field>
                    </div>
                    {targetUnits > 0 ? (
                      <div className="mt-4">
                        <KV k="Target in base units" v={targetUnits.toLocaleString("en-US")} />
                        <KV k="Protocol minimum" v={formatAsset(s.params.minCommitmentLovelace, "ada")} />
                      </div>
                    ) : null}
                  </Panel>
                ) : null}

                {step === 2 ? (
                  <Panel>
                    <SectionHeading title="Timing" note="Maturity is the settlement deadline; the funding window gates provider allocations." />
                    <div className="grid gap-4 sm:grid-cols-3">
                      <Field label="Maturity (days from now)" required>
                        <Input inputMode="numeric" value={draft.maturityDays} onChange={(e) => set("maturityDays", e.target.value.replace(/[^0-9]/g, ""))} />
                      </Field>
                      <Field label="Window opens (days)" required>
                        <Input inputMode="numeric" value={draft.windowOpenDays} onChange={(e) => set("windowOpenDays", e.target.value.replace(/[^0-9]/g, ""))} />
                      </Field>
                      <Field label="Window closes (days)" required hint={`Protocol maximum: ${s.params.maxFundingWindowDays} days`}>
                        <Input inputMode="numeric" value={draft.windowCloseDays} onChange={(e) => set("windowCloseDays", e.target.value.replace(/[^0-9]/g, ""))} />
                      </Field>
                    </div>
                    <div className="mt-3 rounded-card border border-hairline bg-alloy/25 px-4 py-3 text-xs leading-relaxed text-mist">
                      If the window closes below target, the ExpireUnfunded redeemer returns deposits
                      pro rata. If maturity passes without an authorized repayment, the validator
                      freezes withdrawals and preserves provider claims.
                    </div>
                  </Panel>
                ) : null}

                {step === 3 ? (
                  <Panel>
                    <SectionHeading title="Collateral" note="Collateral gives providers a deterministic recovery path; it never makes repayment guaranteed." />
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="Required coverage (% of target)" required hint="Governance minimum is 110%.">
                        <Input inputMode="numeric" value={draft.collateralRatio} onChange={(e) => set("collateralRatio", e.target.value.replace(/[^0-9]/g, ""))} />
                      </Field>
                      <Field label="Collateral to lock">
                        <div className="num rounded-[8px] border border-hairline bg-alloy/25 px-3 py-2 text-[13px]">
                          {formatAsset(collateralUnits, draft.asset)}
                        </div>
                      </Field>
                    </div>
                    <div className="mt-3">
                      <KV k="Beneficiary label" v={draft.beneficiaryLabel || "Beneficiary"} mono={false} />
                      <KV k="Beneficiary address" v={draft.beneficiaryAddress || "addr_test1qzbeneficiary0000"} />
                      <div className="mt-3 grid gap-4 sm:grid-cols-2">
                        <Field label="Beneficiary label">
                          <Input value={draft.beneficiaryLabel} onChange={(e) => set("beneficiaryLabel", e.target.value)} placeholder="Pumpsource Traders" />
                        </Field>
                        <Field label="Beneficiary address (preprod)">
                          <Input value={draft.beneficiaryAddress} onChange={(e) => set("beneficiaryAddress", e.target.value)} placeholder="addr_test1..." />
                        </Field>
                      </div>
                    </div>
                  </Panel>
                ) : null}

                {step === 4 ? (
                  <Panel>
                    <SectionHeading
                      title="Evidence"
                      note="The document stays off-chain; only its SHA-256 hash is published. A hash proves the document existed at publication time - nothing more."
                    />
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="Evidence label">
                        <Input value={draft.evidenceLabel} onChange={(e) => set("evidenceLabel", e.target.value)} placeholder="Purchase order 2231 (signed)" />
                      </Field>
                      <Field label="Disclosure">
                        <Select value={draft.disclosedTo} onChange={(e) => set("disclosedTo", e.target.value as Draft["disclosedTo"])}>
                          <option value="counterparties">Counterparties only</option>
                          <option value="public">Public registry</option>
                        </Select>
                      </Field>
                    </div>
                    <div
                      className="mt-4 flex flex-col items-center justify-center rounded-card border border-dashed border-hairline px-6 py-8 text-center transition-colors duration-micro hover:border-violet-singularity/40"
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={async (e) => {
                        e.preventDefault();
                        const f = e.dataTransfer.files?.[0];
                        if (!f) return;
                        const buf = await f.arrayBuffer();
                        set("evidenceHash", await sha256Hex(buf));
                        set("evidenceSize", f.size);
                        set("evidenceType", f.type || "application/octet-stream");
                        if (!draft.evidenceLabel) set("evidenceLabel", f.name);
                      }}
                    >
                      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="mb-2 text-mist">
                        <path d="M12 3v12m0 0 4-4m-4 4-4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <div className="text-[13px] text-porcelain">Drop a document, or</div>
                      <label className="mt-2 cursor-pointer text-xs text-ion hover:text-porcelain">
                        choose a file
                        <input
                          type="file"
                          className="hidden"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            const buf = await f.arrayBuffer();
                            set("evidenceHash", await sha256Hex(buf));
                            set("evidenceSize", f.size);
                            set("evidenceType", f.type || "application/octet-stream");
                            if (!draft.evidenceLabel) set("evidenceLabel", f.name);
                          }}
                        />
                      </label>
                      <div className="mt-2 text-2xs text-mist">Hashed locally with WebCrypto. The file never leaves your device.</div>
                    </div>
                    {draft.evidenceHash ? (
                      <div className="mt-3 rounded-card border border-glacier/30 bg-glacier/5 px-4 py-3">
                        <div className="num break-all text-xs text-glacier">{draft.evidenceHash}</div>
                        <div className="mt-1 text-2xs text-mist">
                          {draft.evidenceLabel} · {(draft.evidenceSize / 1024).toFixed(0)} KB · {draft.evidenceType}
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 rounded-card border border-solar/40 bg-solar/5 px-4 py-2.5 text-xs text-solar">
                        A published evidence hash is required before the validator accepts
                        PublishCommitment.
                      </div>
                    )}
                  </Panel>
                ) : null}

                {step === 5 ? (
                  <Panel>
                    <SectionHeading title="Dependencies" note="Compose obligations into a graph: a linked commitment cannot settle until its dependencies settle." />
                    {orgCommitments.length === 0 ? (
                      <p className="text-xs text-mist">
                        {myOrg?.name} has no other live commitments to link yet.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {orgCommitments.map((c) => {
                          const on = draft.dependsOn.includes(c.id);
                          return (
                            <button
                              key={c.id}
                              onClick={() =>
                                set("dependsOn", on ? draft.dependsOn.filter((x) => x !== c.id) : [...draft.dependsOn, c.id])
                              }
                              className={`flex w-full items-center justify-between rounded-card border px-4 py-2.5 text-left transition-colors duration-micro ${
                                on ? "border-violet-singularity/50 bg-violet-singularity/10" : "border-hairline bg-alloy/20 hover:bg-alloy/40"
                              }`}
                            >
                              <div>
                                <span className="num text-2xs text-mist">{c.id}</span>
                                <div className="text-[13px] text-porcelain">{c.title}</div>
                              </div>
                              <Badge tone={STATUS_META[c.status].tone}>{STATUS_META[c.status].label}</Badge>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </Panel>
                ) : null}

                {step === 6 ? (
                  <Panel>
                    <SectionHeading title="Simulate settlement" note="The waterfall runs top to bottom; the sum of all lines equals the input exactly." />
                    <div className="mb-4 flex items-center gap-3">
                      <Button variant="secondary" onClick={() => void simulateSettlement()}>
                        Run simulation at target
                      </Button>
                      <span className="text-xs text-mist">
                        Input = principal + provider yield ({formatPct(Number(draft.yieldBps), 2)}) + fees
                      </span>
                    </div>
                    {wfPreview ? (
                      <>
                        <WaterfallView
                          lines={wfPreview.lines}
                          asset={wfPreview.asset}
                          inputAmount={wfPreview.inputAmount}
                          conservation={wfPreview.conservation}
                        />
                        <div className="mt-3">
                          <KV k="Collateral released at settlement" v={formatAsset(collateralUnits, draft.asset)} />
                        </div>
                      </>
                    ) : (
                      <p className="text-xs text-mist">Run the simulation to inspect the distribution.</p>
                    )}
                  </Panel>
                ) : null}

                {step === 7 ? (
                  <Panel>
                    <SectionHeading title="Review" note="Everything below is what providers will inspect on the Exchange." />
                    <KV k="Organization" v={myOrg?.name ?? draft.orgId} mono={false} />
                    <KV k="Type" v={CATEGORY_LABEL[draft.category]} mono={false} />
                    <KV k="Title" v={draft.title || "Untitled commitment"} mono={false} />
                    <KV k="Target" v={formatAsset(targetUnits, draft.asset)} />
                    <KV k="Collateral" v={`${formatAsset(collateralUnits, draft.asset)} @ ${draft.collateralRatio}%`} />
                    <KV k="Maturity" v={`in ${draft.maturityDays} days`} />
                    <KV k="Funding window" v={`opens +${draft.windowOpenDays}d, closes +${draft.windowCloseDays}d`} />
                    <KV k="Provider yield" v={formatPct(Number(draft.yieldBps), 2)} />
                    <KV k="Evidence hash" v={draft.evidenceHash ? shortHash(draft.evidenceHash, 10) : "none"} />
                    <KV k="Dependencies" v={draft.dependsOn.length ? draft.dependsOn.join(", ") : "none"} />
                    <div className="mt-4">
                      <Button variant="primary" onClick={() => void createDraft()}>
                        Create draft commitment
                      </Button>
                    </div>
                    {createdId ? (
                      <div className="mt-3 rounded-card border border-glacier/30 bg-glacier/5 px-4 py-2.5 text-xs text-glacier">
                        Draft {createdId} created. Continue to sign & publish.
                      </div>
                    ) : null}
                  </Panel>
                ) : null}

                {step === 8 ? (
                  <Panel>
                    <SectionHeading title="Sign & publish" note="The wallet signs the collateral lock and the PublishCommitment transaction. The validator checks guards before the state changes." />
                    <div className="space-y-3">
                      <KV k="Transaction 1" v="Collateral lock (originator → script UTxO)" mono={false} />
                      <KV k="Transaction 2" v="PublishCommitment redeemer (draft → published)" mono={false} />
                      <KV k="Guards checked" v="collateral coverage · evidence present · window opens in future · target ≥ minimum" mono={false} />
                      <KV k="Fee estimate" v={formatAsset(174_833 + 172_000, "ada", { decimals: 2 })} />
                    </div>
                    <div className="mt-4">
                      <Button variant="primary" disabled={!createdId} loading={publishing} onClick={() => void signAndPublish()}>
                        {createdId ? "Sign both transactions" : "Create the draft first (Review step)"}
                      </Button>
                    </div>
                  </Panel>
                ) : null}

                {step >= STEPS.length ? (
                  <Panel>
                    <SectionHeading title="Monitoring" note="Your published commitment is live on the Exchange." />
                    {createdId ? (
                      <button onClick={() => setSelected(createdId)} className="text-sm text-ion hover:text-porcelain">
                        Open {createdId} →
                      </button>
                    ) : null}
                    <div className="mt-4">
                      <div className="label-micro mb-2">Organization drafts</div>
                      {orgDrafts.length === 0 ? (
                        <p className="text-xs text-mist">No other drafts for this workspace.</p>
                      ) : (
                        <div className="space-y-2">
                          {orgDrafts.map((d) => (
                            <button key={d.id} onClick={() => setSelected(d.id)} className="flex w-full items-center justify-between rounded-card border border-hairline bg-alloy/20 px-3 py-2 text-left hover:bg-alloy/40">
                              <span className="text-[13px] text-porcelain">{d.title}</span>
                              <Badge tone="mist">Draft</Badge>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </Panel>
                ) : null}

                {/* Step navigation */}
                {step < STEPS.length ? (
                  <div className="flex items-center justify-between">
                    <Button variant="ghost" disabled={step === 0} onClick={() => setStep((x) => Math.max(0, x - 1))}>
                      Back
                    </Button>
                    <div className="flex items-center gap-3">
                      {!canAdvance ? (
                        <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-2xs text-solar">
                          Complete this step to continue
                        </motion.span>
                      ) : null}
                      <Button
                        variant="primary"
                        disabled={!canAdvance}
                        onClick={() => setStep((x) => Math.min(STEPS.length, x + 1))}
                      >
                        Continue
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            <CommitmentDetailDrawer commitmentId={selected} onClose={() => setSelected(null)} />
          </div>
        );
      }}
    </ModuleFrame>
  );
}
