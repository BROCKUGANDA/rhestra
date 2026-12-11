"use client";

import React, { useCallback, useState } from "react";
import { ModuleFrame } from "@/components/ModuleFrame";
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
  TextArea,
  Field,
} from "@/components/primitives/ui";
import { ProtocolGlyph } from "@/components/glyphs/ProtocolGlyph";
import { shortHash, timeAgo, formatDate } from "@/lib/protocol/format";
import type { Attestation, EvidenceRecord } from "@/lib/protocol/types";
import { useAppState } from "@/lib/client/store";

interface RegistryRow extends EvidenceRecord {
  commitmentId: string;
  commitmentTitle: string;
  orgName: string;
  attestations: Attestation[];
}

export function EvidenceView() {
  const { playTone, pushToast } = useAppState();
  const [tab, setTab] = useState("registry");
  const [verifyInput, setVerifyInput] = useState("");
  const [verifyResult, setVerifyResult] = useState<{ verified: boolean; reason: string; matches: { commitmentId: string; label: string; txHash: string; publishedAt: number }[] } | null>(null);
  const [verifying, setVerifying] = useState(false);

  const verify = useCallback(async () => {
    setVerifying(true);
    try {
      let hash = verifyInput.trim().toLowerCase();
      // Accept raw text and hash it locally, or accept a hex digest directly.
      if (!/^[a-f0-9]{64}$/.test(hash)) {
        const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifyInput));
        hash = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
      }
      const res = await fetch("/api/evidence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sha256: hash }),
      });
      const data = await res.json();
      setVerifyResult({ ...data, reason: `${data.reason} (checked digest ${shortHash(hash, 8)})` });
      if (data.verified) playTone("confirm");
    } finally {
      setVerifying(false);
    }
  }, [verifyInput, playTone]);

  return (
    <ModuleFrame>
      {(s) => {
        const registry: RegistryRow[] = s.commitments.flatMap((c) =>
          c.evidence.map((e) => ({
            ...e,
            commitmentId: c.id,
            commitmentTitle: c.title,
            orgName: c.orgName,
            attestations: c.attestations.filter((a) => a.evidenceId === e.id),
          }))
        );
        const allAttestations: (Attestation & { commitmentId: string })[] = s.commitments.flatMap((c) =>
          c.attestations.map((a) => ({ ...a, commitmentId: c.id }))
        );
        const disputes = allAttestations.filter((a) => a.status === "disputed");

        return (
          <div>
            <PageHeader
              glyph={<ProtocolGlyph name="evidence" size={22} />}
              module="Evidence Registry"
              title="Document hashes, attestations and disputes"
              lede="The registry records what was published and when - a hash proves the document existed at publication time, not that its claims are true. Oracle and counterparty risk are disclosed, never hidden."
            />

            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Stat label="Evidence records" value={`${registry.length}`} sub="SHA-256 digests published on-chain" tone="ion" />
              <Stat label="Attestations" value={`${allAttestations.length}`} sub={`${allAttestations.filter((a) => a.status === "attested").length} attested`} tone="glacier" />
              <Stat label="Disputed" value={`${disputes.length}`} sub="Contested claims, frozen states" tone="ember" />
              <Stat label="Public disclosures" value={`${registry.filter((r) => r.disclosedTo === "public").length}`} sub="Open registry entries" tone="mist" />
            </div>

            <div className="mt-6">
              <Tabs
                active={tab}
                onChange={setTab}
                tabs={[
                  { id: "registry", label: "Registry", count: registry.length },
                  { id: "attestations", label: "Attestations", count: allAttestations.length },
                  { id: "verify", label: "Verify a document" },
                ]}
              />
            </div>

            <div className="mt-6 space-y-5">
              {tab === "registry" ? (
                registry.length === 0 ? (
                  <EmptyState glyph={<ProtocolGlyph name="evidence" size={28} />} title="Registry empty" note="Publish evidence hashes from Commitment Studio." />
                ) : (
                  <div className="grid gap-3 lg:grid-cols-2">
                    {registry.map((e) => (
                      <Panel key={e.commitmentId + e.id} className="!p-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="num text-2xs text-mist">{e.commitmentId}</span>
                              <Badge tone={e.disclosedTo === "public" ? "glacier" : "ion"}>{e.disclosedTo}</Badge>
                            </div>
                            <div className="mt-1.5 text-[13px] font-medium text-porcelain">{e.label}</div>
                            <div className="text-xs text-mist">{e.orgName}</div>
                          </div>
                          <div className="shrink-0 text-right text-2xs text-mist">
                            {formatDate(e.publishedAt)}
                            <div className="num">{(e.sizeBytes / 1024).toFixed(0)} KB</div>
                          </div>
                        </div>
                        <div className="num mt-2 break-all rounded-lg border border-hairline bg-obsidian/60 px-2.5 py-1.5 text-2xs text-ion">
                          {e.sha256}
                        </div>
                        <div className="num mt-1.5 text-2xs text-mist">tx {shortHash(e.txHash, 8)}</div>
                      </Panel>
                    ))}
                  </div>
                )
              ) : null}

              {tab === "attestations" ? (
                <Panel>
                  <SectionHeading
                    title="Attestation ledger"
                    note="Attestations are statements by authorized actors. They are recorded facts about a claim - not proof of the claim itself."
                  />
                  <div className="space-y-2">
                    {allAttestations.map((a) => (
                      <div
                        key={a.commitmentId + a.id}
                        className={`rounded-card border px-4 py-3 ${
                          a.status === "disputed"
                            ? "border-ember/40 bg-ember/5"
                            : a.status === "attested"
                              ? "border-glacier/25 bg-glacier/5"
                              : "border-solar/30 bg-solar/5"
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="num text-2xs text-mist">{a.commitmentId}</span>
                            <div className="text-[13px] text-porcelain">{a.claim}</div>
                            <div className="num mt-1 text-2xs text-mist">
                              issuer {a.issuer.replace("_", " ")} · subject {a.subject} · {timeAgo(a.issuedAt)} · tx {shortHash(a.txHash)}
                            </div>
                          </div>
                          <Badge tone={a.status === "attested" ? "glacier" : a.status === "disputed" ? "ember" : "solar"}>{a.status}</Badge>
                        </div>
                        {a.note ? <p className="mt-2 text-xs text-mist">{a.note}</p> : null}
                      </div>
                    ))}
                  </div>
                </Panel>
              ) : null}

              {tab === "verify" ? (
                <div className="grid gap-5 lg:grid-cols-2">
                  <Panel>
                    <SectionHeading
                      title="Verify a document"
                      note="Drop in the exact file bytes or paste the text: the digest is computed locally with WebCrypto and checked against the registry."
                    />
                    <Field label="Document content or SHA-256 digest">
                      <TextArea
                        value={verifyInput}
                        onChange={(e) => setVerifyInput(e.target.value)}
                        placeholder="Paste document text, or a 64-character sha256 hex digest"
                      />
                    </Field>
                    <div className="mt-3">
                      <Button variant="primary" loading={verifying} onClick={() => void verify()} disabled={!verifyInput.trim()}>
                        Compute digest & verify
                      </Button>
                    </div>
                    <div className="mt-4 rounded-card border border-hairline bg-alloy/25 px-4 py-3 text-xs leading-relaxed text-mist">
                      Verification answers one question only: was this exact content published, and
                      when. It cannot tell you whether the underlying invoice, business or delivery
                      was genuine.
                    </div>
                  </Panel>
                  <Panel>
                    <SectionHeading title="Result" />
                    {verifyResult ? (
                      <div
                        className={`rounded-card border px-4 py-4 ${
                          verifyResult.verified ? "border-glacier/40 bg-glacier/5" : "border-solar/40 bg-solar/5"
                        }`}
                      >
                        <div className={`font-display text-[15px] font-semibold ${verifyResult.verified ? "text-glacier" : "text-solar"}`}>
                          {verifyResult.verified ? "Verified against the registry" : "No match in the registry"}
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-mist">{verifyResult.reason}</p>
                        {verifyResult.matches.length > 0 ? (
                          <div className="mt-3 space-y-2">
                            {verifyResult.matches.map((m) => (
                              <div key={m.commitmentId + m.txHash}>
                                <KV k="Commitment" v={m.commitmentId} />
                                <KV k="Label" v={m.label} mono={false} />
                                <KV k="Published tx" v={shortHash(m.txHash)} />
                                <KV k="Published at" v={formatDate(m.publishedAt)} />
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <p className="text-xs text-mist">Run a verification to see the result here.</p>
                    )}
                    <div className="mt-5">
                      <SectionHeading title="Try it" note="Known registry content you can paste:" />
                      <div className="space-y-1.5">
                        {["solara-procurement-contract-v3-signed", "pumpsource-delivery-scan", "amani-loi-4471"].map((t) => (
                          <button key={t} onClick={() => setVerifyInput(t)} className="num block w-full rounded-lg border border-hairline bg-alloy/25 px-3 py-2 text-left text-xs text-ion hover:bg-alloy/50">
                            {t}
                          </button>
                        ))}
                      </div>
                      <div className="mt-3">
                        <Button size="sm" variant="secondary" onClick={() => setVerifyInput("a document that was never published on RHESTRA")}>
                          Load a negative example
                        </Button>
                      </div>
                    </div>
                  </Panel>
                </div>
              ) : null}
            </div>
          </div>
        );
      }}
    </ModuleFrame>
  );
}
