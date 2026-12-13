"use client";

import React, { useCallback, useState } from "react";
import { ModuleFrame } from "@/components/ModuleFrame";
import {
  Badge,
  Button,
  KV,
  Panel,
  PageHeader,
  SectionHeading,
  Tabs,
  DataTable,
} from "@/components/primitives/ui";
import { ProtocolGlyph } from "@/components/glyphs/ProtocolGlyph";
import { formatPct, shortHash, timeAgo } from "@/lib/protocol/format";
import { TRANSITIONS, PROTOCOL_VERSION } from "@/lib/protocol/types";

const API_ROUTES: { method: string; path: string; purpose: string; auth: string }[] = [
  { method: "GET", path: "/api/protocol", purpose: "Full protocol snapshot: commitments, pools, reservations, params, events, chain", auth: "public read" },
  { method: "GET", path: "/api/commitments", purpose: "List commitments (filters: status, category, orgId)", auth: "public read" },
  { method: "POST", path: "/api/commitments", purpose: "Create a draft commitment (Journey A input)", auth: "session" },
  { method: "GET", path: "/api/commitments/{id}", purpose: "Commitment detail with reservations and waterfall previews", auth: "public read" },
  { method: "POST", path: "/api/commitments/{id}/actions", purpose: "Lifecycle dispatch: publish, fund, settle_prepare, settle_execute, expire, dispute, resolve_fulfillment, late_settlement, recover, refund, attest_repayment, publish_evidence", auth: "wallet signature (simulated)" },
  { method: "POST", path: "/api/waterfall", purpose: "Deterministic waterfall preview for any repayment input", auth: "public read" },
  { method: "GET/POST", path: "/api/pools", purpose: "Pool list; deposit and withdraw actions", auth: "session" },
  { method: "GET/POST", path: "/api/wallet", purpose: "CIP-30-shaped discovery, connect and sign simulation", auth: "public" },
  { method: "GET", path: "/api/stream", purpose: "Server-Sent Events: chain ticks and protocol events", auth: "public" },
  { method: "GET/POST", path: "/api/intelligence", purpose: "Analyst agent reports; scenario simulation", auth: "public read (read-only agents)" },
  { method: "GET/POST", path: "/api/governance", purpose: "Protocol parameters; governance-approved changes", auth: "governance role (RBAC)" },
  { method: "GET/POST", path: "/api/evidence", purpose: "Evidence registry; SHA-256 verification", auth: "public read / session publish" },
  { method: "GET/POST", path: "/api/webhooks", purpose: "Webhook subscriptions and signed test deliveries", auth: "HMAC signature" },
  { method: "GET/POST/DELETE", path: "/api/session", purpose: "Identity + RBAC: signed HttpOnly session cookie, 8h expiry", auth: "signed cookie" },
  { method: "GET/POST", path: "/api/billing", purpose: "Plans, subscription, invoices; checkout / sandbox_pay / cancel", auth: "member role; provider-hosted checkout" },
  { method: "POST", path: "/api/webhooks/paystack", purpose: "Paystack webhook receiver; HMAC-SHA512 verified, idempotent per reference", auth: "provider signature" },
  { method: "GET", path: "/api/openapi", purpose: "OpenAPI 3.1 contract for SDK generation", auth: "public" },
  { method: "GET", path: "/api/health", purpose: "Health probe for load balancers and monitors", auth: "public" },
];

const SDK_SNIPPET = `import { MeshTxBuilder, BlockfrostProvider } from "@mesh-sdk/core";
import { SettlementProvider } from "./adapters/settlement";

// RHESTRA off-chain builder seam (MeshJS-flavored).
// The adapter - never the dApp - owns provider specifics.
const provider = new BlockfrostProvider(process.env.BF_PREPROD_KEY!);

class RhestraSettlement implements SettlementProvider {
  async prepare(req: SettlementRequest): Promise<PreparedSettlement> {
    const res = await fetch(\`\${API}/api/commitments/\${req.commitmentId}/actions\`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "settle_prepare", repaymentInput: req.repaymentInput }),
    });
    return res.json();
  }
  async submit(tx: SignedTransaction): Promise<SubmissionResult> {
    const builder = new MeshTxBuilder({ fetcher: provider, submitter: provider });
    const signed = await wallet.signTx(builder.complete(), true);
    const hash = await provider.submitTx(signed);
    return { accepted: true, txHash: hash };
  }
  // getStatus / reconcile: index-backed reads, same interface.
}`;

interface WebhookInfo {
  subscriptions: { id: string; topic: string; target: string; status: string }[];
  recentTopics: string[];
  signatureScheme: string;
  latestEventId: string | null;
}

interface WebhookResult {
  ok: boolean;
  payload: Record<string, unknown>;
  headers: Record<string, string>;
  deliveries?: { target: string; ok: boolean; status: number | null; error?: string }[];
  note: string;
}

export function DevelopersView() {
  const [tab, setTab] = useState("api");
  const [whInfo, setWhInfo] = useState<WebhookInfo | null>(null);
  const [whResult, setWhResult] = useState<WebhookResult | null>(null);
  const [busy, setBusy] = useState(false);

  const fireWebhook = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (data.ok) setWhResult(data);
      else setWhResult({ ok: false, payload: {}, headers: {}, note: data.message ?? "Webhook delivery failed." });
    } finally {
      setBusy(false);
    }
  }, []);

  return (
    <ModuleFrame>
      {(s) => (
        <div>
          <PageHeader
            glyph={<ProtocolGlyph name="developer" size={22} />}
            module="Developer Gateway"
            title="APIs, SDK seam, webhooks and the validator blueprint"
            lede="RHESTRA is infrastructure other Cardano applications integrate. Every external dependency sits behind a typed adapter; the blockchain remains the settlement authority."
          />

          <div className="rounded-card border border-solar/35 bg-solar/5 px-4 py-3.5">
            <div className="flex items-center gap-2">
              <span className="text-solar">
                <ProtocolGlyph name="risk" size={16} />
              </span>
              <span className="text-[13px] font-medium text-porcelain">Audit status - read before integrating</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-mist">
              ContractsLibrary releases are explicitly marked as previews until audited; the RHESTRA
              validators are protocol-specific components specified in the blueprint below. Nothing
              in this build is audited, and no output of this application should be described as
              audited because it composes preview-stage libraries. Fee architecture: origination{" "}
              {formatPct(s.params.originationFeeBps, 2)}, settlement {formatPct(s.params.settlementFeeBps, 2)}.
            </p>
          </div>

          <div className="mt-5 grid gap-4 md:grid-cols-2">
            <Panel>
              <SectionHeading
                title="Cardano settlement seam"
                note="SettlementProvider: preprod-shaped simulator today; Blockfrost, Koios or Yaci adapters drop in without touching product code."
              />
              <div className="space-y-2 text-xs leading-relaxed text-mist">
                <div className="flex items-center justify-between rounded-lg border border-hairline bg-alloy/25 px-3 py-2">
                  <span className="text-porcelain">Off-chain builders</span>
                  <span className="num">MeshJS · TypeScript</span>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-hairline bg-alloy/25 px-3 py-2">
                  <span className="text-porcelain">Validators</span>
                  <span className="num">Aiken blueprint (8 components)</span>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-hairline bg-alloy/25 px-3 py-2">
                  <span className="text-porcelain">Wallets</span>
                  <span className="num">CIP-30 discovery + signing</span>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-hairline bg-alloy/25 px-3 py-2">
                  <span className="text-porcelain">Live feed</span>
                  <span className="num">SSE ticker + protocol events</span>
                </div>
              </div>
            </Panel>
            <Panel>
              <SectionHeading
                title="Fiat payment seam"
                note="PaymentProvider: Paystack (initialize, verify, HMAC-SHA512 webhooks) or the disclosed sandbox ledger when no keys are configured."
              />
              <div className="space-y-2 text-xs leading-relaxed text-mist">
                <div className="flex items-center justify-between rounded-lg border border-hairline bg-alloy/25 px-3 py-2">
                  <span className="text-porcelain">Checkout</span>
                  <span className="num">POST /transaction/initialize</span>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-hairline bg-alloy/25 px-3 py-2">
                  <span className="text-porcelain">Verification</span>
                  <span className="num">GET /transaction/verify/:ref</span>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-hairline bg-alloy/25 px-3 py-2">
                  <span className="text-porcelain">Webhooks</span>
                  <span className="num">x-paystack-signature · idempotent</span>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-hairline bg-alloy/25 px-3 py-2">
                  <span className="text-porcelain">Billing surface</span>
                  <span className="num">/billing · plans + invoices</span>
                </div>
              </div>
            </Panel>
          </div>

          <div className="mt-5">
            <Tabs
              active={tab}
              onChange={setTab}
              tabs={[
                { id: "api", label: "API reference", count: API_ROUTES.length },
                { id: "sdk", label: "SDK & adapters" },
                { id: "webhooks", label: "Webhooks" },
                { id: "blueprint", label: "Validator blueprint", count: 8 },
              ]}
            />
          </div>

          <div className="mt-6">
            {tab === "api" ? (
              <Panel>
                <SectionHeading title="Gateway surface" note={`Version ${PROTOCOL_VERSION} · same-origin, relative URLs only.`} />
                <DataTable<{ method: string; path: string; purpose: string; auth: string }>
                  columns={[
                    { key: "method", header: "Method", render: (r) => <span className="num rounded border border-hairline bg-alloy/40 px-1.5 py-0.5 text-2xs text-ion">{r.method}</span> },
                    { key: "path", header: "Route", render: (r) => <span className="num text-xs text-porcelain">{r.path}</span> },
                    { key: "purpose", header: "Purpose" },
                    { key: "auth", header: "Authorization", render: (r) => <span className="text-xs text-mist">{r.auth}</span> },
                  ]}
                  rows={API_ROUTES}
                  rowKey={(r) => r.method + r.path}
                />
              </Panel>
            ) : null}

            {tab === "sdk" ? (
              <div className="grid gap-5 lg:grid-cols-[1.35fr_1fr]">
                <Panel>
                  <SectionHeading title="SettlementProvider adapter" note="The interface every integration implements; the adapter can never change protocol rules." />
                  <pre className="num overflow-x-auto rounded-card border border-hairline bg-obsidian/70 p-4 text-2xs leading-relaxed text-ion">
                    {SDK_SNIPPET}
                  </pre>
                </Panel>
                <div className="space-y-4">
                  <Panel>
                    <SectionHeading title="Adapter inventory" note="Replaceable seams, per the integration policy." />
                    <KV k="Wallet layer" v="CIP-30 discovery + signing (simulated)" mono={false} />
                    <KV k="Chain data" v="preprod-shaped simulator → Blockfrost / Koios adapters" mono={false} />
                    <KV k="Submission" v="adapter-owned; dApp never posts raw tx" mono={false} />
                    <KV k="Evidence storage" v="local hashing → S3-compatible object storage" mono={false} />
                    <KV k="Realtime" v="SSE today; WebSocket transport swappable" mono={false} />
                    <KV k="Stablecoin leg" v="tUSDM devnet test asset (simulated)" mono={false} />
                  </Panel>
                  <Panel>
                    <SectionHeading title="Typed seam" />
                    <pre className="num overflow-x-auto rounded-card border border-hairline bg-obsidian/70 p-3 text-2xs text-glacier">{`interface SettlementProvider {
  prepare(request: SettlementRequest): Promise<PreparedSettlement>;
  submit(transaction: SignedTransaction): Promise<SubmissionResult>;
  getStatus(txHash: string): Promise<SettlementStatus>;
  reconcile(reference: string): Promise<ReconciliationResult>;
}`}</pre>
                  </Panel>
                </div>
              </div>
            ) : null}

            {tab === "webhooks" ? (
              <div className="grid gap-5 lg:grid-cols-2">
                <Panel>
                  <SectionHeading title="Subscriptions" note="Topics your service can subscribe to." />
                  {whInfo ? (
                    <div className="space-y-2">
                      {whInfo.subscriptions.length === 0 ? (
                        <p className="text-xs text-mist">
                          No webhook targets configured. Set RHESTRA_WEBHOOK_TARGETS (and RHESTRA_WEBHOOK_SECRET) on the server.
                        </p>
                      ) : (
                        whInfo.subscriptions.map((sub) => (
                          <div key={sub.id} className="flex items-center justify-between rounded-card border border-hairline bg-alloy/25 px-3.5 py-2.5">
                            <div>
                              <span className="num text-xs text-porcelain">{sub.topic}</span>
                              <div className="text-2xs text-mist">{sub.target}</div>
                            </div>
                            <Badge tone="glacier">{sub.status}</Badge>
                          </div>
                        ))
                      )}
                      <div className="mt-3">
                        <KV k="Signature scheme" v={whInfo.signatureScheme} mono={false} />
                      </div>
                    </div>
                  ) : (
                    <Button
                      variant="secondary"
                      onClick={async () => {
                        const res = await fetch("/api/webhooks");
                        setWhInfo(await res.json());
                      }}
                    >
                      Load subscription config
                    </Button>
                  )}
                  <div className="mt-5">
                    <SectionHeading title="Fire a test delivery" note="Signs a payload for the newest protocol event and delivers it to the configured endpoints." />
                    <Button variant="primary" loading={busy} onClick={() => void fireWebhook()}>
                      Send signed test webhook
                    </Button>
                  </div>
                </Panel>
                <Panel>
                  <SectionHeading title="Last delivery" />
                  {whResult ? (
                    <>
                      <KV k="Headers" v={<span className="num break-all text-2xs">{JSON.stringify(whResult.headers)}</span>} />
                      {whResult.deliveries ? (
                        <KV
                          k="Deliveries"
                          v={
                            <span className="num break-all text-2xs">
                              {whResult.deliveries.map((d) => `${d.target}: ${d.ok ? `ok ${d.status}` : `failed${d.status ? ` ${d.status}` : ""}${d.error ? ` (${d.error})` : ""}`}`).join("\n")}
                            </span>
                          }
                        />
                      ) : null}
                      <pre className="num mt-3 max-h-72 overflow-auto rounded-card border border-hairline bg-obsidian/70 p-3 text-2xs leading-relaxed text-glacier">
                        {JSON.stringify(whResult.payload, null, 2)}
                      </pre>
                      <p className="mt-2 text-2xs text-mist">{whResult.note}</p>
                    </>
                  ) : (
                    <p className="text-xs text-mist">No test fired yet in this session.</p>
                  )}
                </Panel>
              </div>
            ) : null}

            {tab === "blueprint" ? (
              <div className="space-y-5">
                <Panel>
                  <SectionHeading title="Validator set" note="Protocol-specific Aiken components specified for this build. None are pre-existing audited ContractsLibrary contracts." />
                  <div className="space-y-2">
                    {[
                      ["commitment_validator", "Enforces commitment creation, funding eligibility and permitted state transitions"],
                      ["liquidity_pool_validator", "Controls pool deposits, reservations, utilization and withdrawals"],
                      ["allocation_validator", "Enforces allocation limits; prevents duplicate or excessive funding"],
                      ["collateral_validator", "Enforces collateral requirements and authorized releases"],
                      ["settlement_validator", "Enforces repayment and the deterministic distribution"],
                      ["claim_validator", "Enforces ownership and valid redemption of settlement claims"],
                      ["configuration_validator", "Controls protocol parameters and governance-approved changes"],
                      ["receipt_policy", "Issues uniquely identifiable commitment and position receipts"],
                    ].map(([name, purpose]) => (
                      <div key={name} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-hairline/60 py-2.5 last:border-0">
                        <span className="num text-xs text-violet-singularity">{name}</span>
                        <span className="max-w-xl text-xs text-mist">{purpose}</span>
                      </div>
                    ))}
                  </div>
                </Panel>
                <Panel>
                  <SectionHeading title="State machine (validator-enforced)" note="Every transition names an authorized actor and a redeemer with explicit guards." />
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
                <Panel>
                  <SectionHeading title="Recent protocol transactions" note="Protocol ledger: local engine records and real on-chain transactions." />
                  <div className="space-y-1">
                    {s.commitments.every((c) => c.txs.length === 0) ? (
                      <p className="py-4 text-xs text-mist">No transactions yet.</p>
                    ) : (
                      s.commitments
                      .flatMap((c) => c.txs.map((t) => ({ ...t, commitmentId: c.id })))
                      .sort((a, b) => b.at - a.at)
                      .slice(0, 12)
                      .map((t, i) => (
                        <div key={i} className="num flex flex-wrap items-center justify-between gap-2 border-b border-hairline/50 py-1.5 text-2xs text-mist last:border-0">
                          <span>
                            <span className="text-porcelain">{shortHash(t.txHash, 8)}</span> · {t.purpose} · {t.commitmentId}
                          </span>
                          <span>
                            {t.source === "chain" ? `block ${t.blockHeight} · slot ${t.slot}` : "local record"} · fee {(t.feeLovelace / 1_000_000).toFixed(3)} ADA · {timeAgo(t.at)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </Panel>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </ModuleFrame>
  );
}
