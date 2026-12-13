"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Drawer } from "@/components/primitives/overlays";
import {
  Badge,
  Button,
  DataTable,
  ErrorState,
  Field,
  Input,
  KV,
  Panel,
  Select,
  SectionHeading,
  SkeletonBlock,
} from "@/components/primitives/ui";
import { FailureStrip, StateStrip, WaterfallView } from "@/components/charts/instruments";
import {
  STATUS_META,
  formatAsset,
  formatDate,
  formatPct,
  shortHash,
  timeAgo,
  RISK_TONE,
  riskLabel,
} from "@/lib/protocol/format";
import { CATEGORY_LABEL, type Commitment, type Reservation } from "@/lib/protocol/types";
import type { CommitmentDetail, WaterfallPreview } from "@/lib/protocol/api";
import { useAppState } from "@/lib/client/store";
import { callCommitmentAction } from "@/components/ModuleFrame";
import { buildEvidenceBundle, downloadTextFile, evidenceBundleFileName } from "@/lib/client/export";


type OnchainPublishState =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "disabled" }
  | { kind: "confirmed"; txHash: string; blockHeight: number | null; explorerUrl: string }
  | { kind: "failed"; message: string }
  | { kind: "uncertain"; txHash: string | null; message: string };

function explorerTxUrlOf(txHash: string): string {
  return `https://preprod.cexplorer.io/tx/${txHash}`;
}
/* ------------------------------------------------------------------ */

function WaterfallTabs({ full, partial }: { full: WaterfallPreview; partial: WaterfallPreview }) {
  const [mode, setMode] = useState<"full" | "partial70">("full");
  const wf = mode === "full" ? full : partial;
  return (
    <div>
      <div className="mb-3 flex gap-1.5">
        {[
          { id: "full", label: "At full repayment" },
          { id: "partial70", label: "At 70% repayment" },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={mode === t.id}
            onClick={() => setMode(t.id as typeof mode)}
            className={`rounded-full border px-3 py-1 text-2xs transition-colors duration-micro ${
              mode === t.id
                ? "border-violet-singularity/50 bg-violet-singularity/15 text-porcelain"
                : "border-hairline text-mist hover:text-porcelain"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <WaterfallView
        lines={wf.lines}
        asset={wf.asset}
        inputAmount={wf.inputAmount}
        conservation={wf.conservation}
        compact
      />
      {wf.shortfall ? (
        <div className="mt-3 rounded-card border border-solar/40 bg-solar/5 px-3 py-2 text-xs text-solar">
          Shortfall scenario: principal is repaid pro rata before any yield; the validator preserves
          outstanding claims and permits only authorized dispute or recovery transitions.
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */

export function CommitmentDetailDrawer({
  commitmentId,
  onClose,
}: {
  commitmentId: string | null;
  onClose: () => void;
}) {
  const { refresh, pushToast, wallet, simulate, playTone, buzz, can, session } = useAppState();
  const isVisitor = !session || session.role === "visitor";
  const [detail, setDetail] = useState<CommitmentDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [fundAmount, setFundAmount] = useState("");
  const [poolId, setPoolId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [onchainState, setOnchainState] = useState<OnchainPublishState>({ kind: "idle" });
  const [onchainFundState, setOnchainFundState] = useState<OnchainPublishState>({ kind: "idle" });
  const [onchainSettleState, setOnchainSettleState] = useState<OnchainPublishState>({ kind: "idle" });

  const load = useCallback(async () => {
    if (!commitmentId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/commitments/${encodeURIComponent(commitmentId)}`, { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.commitment) {
        setDetail(null);
        setLoadError(data?.message ?? "This commitment could not be loaded. It may have been removed, or the API is unavailable.");
        return;
      }
      setDetail(data);
      setLoadError(null);
    } catch {
      setDetail(null);
      setLoadError("Network error while loading this commitment. Check your connection and retry.");
    } finally {
      setLoading(false);
    }
  }, [commitmentId]);

  useEffect(() => {
    // Never show the previous commitment while the next one loads.
    setDetail(null);
    setLoadError(null);
    setOnchainState({ kind: "idle" });
    setOnchainFundState({ kind: "idle" });
    setOnchainSettleState({ kind: "idle" });
    void load();
  }, [load]);

  const requireWallet = useCallback((): boolean => {
    if (!wallet || wallet.networkId !== 0) {
      pushToast({
        title: "Wallet required",
        detail:
          wallet && wallet.networkId !== 0
            ? "Connected wallet is not on preprod."
            : "Connect a CIP-30 wallet to authorize protocol actions.",
        tone: "attention",
      });
      return false;
    }
    return true;
  }, [wallet, pushToast]);

  const act = useCallback(
    async (action: string, payload: Record<string, unknown> = {}, tone: "confirm" | "allocation" | "settlement" | "warning" = "confirm") => {
      if (!commitmentId) return;
      if (!requireWallet()) return;
      setBusy(action);
      try {
        const result = await callCommitmentAction(commitmentId, action, payload);
        if (result.ok) {
          pushToast({ title: result.message, detail: result.txHash ? `tx ${shortHash(result.txHash)}` : undefined, tone: "success" });
          playTone(tone);
          buzz();
          await load();
          await refresh();
        } else {
          pushToast({ title: "Action rejected", detail: result.message, tone: "error" });
          playTone("warning");
        }
      } finally {
        setBusy(null);
      }
    },
    [commitmentId, requireWallet, pushToast, playTone, buzz, load, refresh]
  );

  const fund = useCallback(async () => {
    if (!detail || !wallet) {
      pushToast({ title: "Connect a wallet first", tone: "attention" });
      return;
    }
    const c = detail.commitment;
    const remaining = c.targetAmount - c.fundedAmount;
    const amount = Math.round(Number(fundAmount) * 1_000_000);
    if (!Number.isFinite(amount) || amount <= 0) {
      pushToast({ title: "Enter a valid allocation", tone: "attention" });
      return;
    }
    if (amount > remaining) {
      pushToast({
        title: "Allocation exceeds remaining capacity",
        detail: `Remaining: ${formatAsset(remaining, c.asset)}`,
        tone: "error",
      });
      return;
    }
    // Simulated signing + submission through the wallet adapter.
    setBusy("fund");
    try {
      const signRes = await fetch("/api/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sign", simulate, amountLovelace: amount, purpose: `fund:${c.id}` }),
      });
      const signData = (await signRes.json().catch(() => ({}))) as { message?: string };
      if (!signRes.ok) {
        pushToast({ title: "Transaction not submitted", detail: signData.message ?? "The wallet declined to sign this transaction.", tone: "error" });
        playTone("warning");
        return;
      }
    } catch {
      pushToast({ title: "Transaction not submitted", detail: "Network error while contacting the wallet service.", tone: "error" });
      playTone("warning");
      return;
    } finally {
      setBusy(null);
    }
    await act("fund", { amount, poolId: poolId || undefined, providerId: "p_demo", providerLabel: wallet.walletName === "Nami" ? "Keziah Okafor" : `${wallet.walletName} wallet` }, "allocation");
    setFundAmount("");
  }, [detail, wallet, fundAmount, poolId, simulate, pushToast, playTone, act]);

  /**
   * Real preprod publish via POST /api/chain/publish (server operator
   * wallet signs + submits). Distinct states: pending / confirmed /
   * failed / uncertain / disabled. A timeout or submit-uncertain
   * response is NEVER retried automatically — the tx may already be
   * on-chain; the operator reconciles by tx hash in the explorer.
   */
  const publishOnchain = useCallback(async () => {
    if (!commitmentId || onchainState.kind === "pending") return;
    setOnchainState({ kind: "pending" });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90_000);
    try {
      const res = await fetch("/api/chain/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commitmentId }),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => null)) as {
        txHash?: string | null;
        blockHeight?: number | null;
        explorerUrl?: string;
        error?: string;
        message?: string;
      } | null;
      if (res.status === 404 && data?.error === "not_found") {
        setOnchainState({ kind: "disabled" });
        return;
      }
      if (res.ok && data?.txHash) {
        setOnchainState({
          kind: "confirmed",
          txHash: data.txHash,
          blockHeight: data.blockHeight ?? null,
          explorerUrl: data.explorerUrl ?? `https://preprod.cexplorer.io/tx/${data.txHash}`,
        });
        playTone("confirm");
        buzz();
        await load();
        await refresh();
        return;
      }
      if (data?.error === "submit_uncertain") {
        setOnchainState({
          kind: "uncertain",
          txHash: data.txHash ?? null,
          message:
            data.message ??
            "Submission outcome is uncertain — the transaction may already be on-chain. Do not resubmit; reconcile by tx hash in the explorer, then reload.",
        });
        playTone("warning");
        return;
      }
      setOnchainState({
        kind: "failed",
        message: data?.message ?? `On-chain publish failed (HTTP ${res.status}). Nothing was submitted.`,
      });
      playTone("warning");
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === "AbortError";
      setOnchainState(
        aborted
          ? {
              kind: "uncertain",
              txHash: null,
              message:
                "The publish request timed out, so the outcome is uncertain — the transaction may already be on-chain. " +
                "Do not resubmit. Reload this commitment shortly; if an on-chain tx hash appears, it landed. Otherwise check the explorer before trying again.",
            }
          : {
              kind: "failed",
              message: "Network error while submitting the on-chain publish. Nothing is known to have been sent; you may retry.",
            }
      );
      playTone("warning");
    } finally {
      clearTimeout(timer);
    }
  }, [commitmentId, onchainState.kind, load, refresh, playTone, buzz]);

  /**
   * Real preprod fund/settle via the server operator wallet. Same
   * state contract as publishOnchain; a timeout or submit-uncertain
   * outcome is NEVER retried automatically. Settle sends no explicit
   * repayment: the server derives full repayment (principal + yield)
   * from the on-chain datum, exactly as the validator requires.
   */
  const driveOnchain = useCallback(
    async (
      kind: "fund" | "settle",
      state: OnchainPublishState,
      setState: (s: OnchainPublishState) => void,
    ) => {
      if (!commitmentId || state.kind === "pending") return;
      setState({ kind: "pending" });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 240_000);
      try {
        const res = await fetch(kind === "fund" ? "/api/chain/fund" : "/api/chain/settle", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ commitmentId }),
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => null)) as {
          txHash?: string | null;
          blockHeight?: number | null;
          explorerUrl?: string;
          error?: string;
          message?: string;
        } | null;
        if (res.status === 404 && data?.error === "not_found") {
          setState({ kind: "disabled" });
          return;
        }
        if ((res.ok || res.status === 409) && data?.txHash) {
          setState({
            kind: "confirmed",
            txHash: data.txHash,
            blockHeight: data.blockHeight ?? null,
            explorerUrl: data.explorerUrl ?? `https://preprod.cexplorer.io/tx/${data.txHash}`,
          });
          playTone("confirm");
          buzz();
          await load();
          await refresh();
          return;
        }
        if (data?.error === "submit_uncertain") {
          setState({
            kind: "uncertain",
            txHash: data.txHash ?? null,
            message:
              data.message ??
              "Submission outcome is uncertain — the transaction may already be on-chain. Do not resubmit; reconcile by tx hash in the explorer, then reload.",
          });
          playTone("warning");
          return;
        }
        setState({
          kind: "failed",
          message: data?.message ?? `On-chain ${kind} failed (HTTP ${res.status}). Nothing was submitted.`,
        });
        playTone("warning");
      } catch (err) {
        const aborted = err instanceof DOMException && err.name === "AbortError";
        setState(
          aborted
            ? {
                kind: "uncertain",
                txHash: null,
                message:
                  `The on-chain ${kind} request timed out, so the outcome is uncertain — the transaction may already be on-chain. ` +
                  "Do not resubmit. Reload this commitment shortly; if an on-chain tx hash appears, it landed. Otherwise check the explorer before trying again.",
              }
            : {
                kind: "failed",
                message: `Network error while submitting the on-chain ${kind}. Nothing is known to have been sent; you may retry.`,
              },
        );
        playTone("warning");
      } finally {
        clearTimeout(timer);
      }
    },
    [commitmentId, load, refresh, playTone, buzz],
  );
  const exportBundle = useCallback(() => {
    if (!detail) return;
    const ok = downloadTextFile(
      evidenceBundleFileName(detail.commitment.id),
      JSON.stringify(buildEvidenceBundle(detail), null, 2),
      "application/json"
    );
    pushToast(
      ok
        ? { title: "Evidence bundle downloaded", detail: `${detail.commitment.id}: commitment, reservations, evidence, attestations and waterfall projections.`, tone: "success" }
        : { title: "Download unavailable", detail: "Your browser blocked the file download.", tone: "error" }
    );
  }, [detail, pushToast]);

  const c = detail?.commitment;
  const meta = c ? STATUS_META[c.status] : null;

  const roleHint = (action: Parameters<typeof can>[0]) =>
    can(action) ? undefined : `Requires role: ${action} - switch identity in the top bar`;

  // Per-action on-chain lifecycle panel (fund/settle). Badges are
  // per-action on purpose: a publish tx never implies funded/settled
  // on-chain, and the engine actions above stay labelled simulated.
  const lifecycleRow = (
    label: string,
    capability: Parameters<typeof can>[0],
    state: OnchainPublishState,
    kind: "fund" | "settle",
    setState: (s: OnchainPublishState) => void,
    doneTxHash: string | undefined,
    doneBlockHeight: number | undefined,
    prerequisite: boolean,
    prerequisiteHint: string,
    extraTxHash?: string,
  ) => {
    const confirmed =
      state.kind === "confirmed"
        ? state
        : doneTxHash
          ? { kind: "confirmed" as const, txHash: doneTxHash, blockHeight: doneBlockHeight ?? null, explorerUrl: explorerTxUrlOf(doneTxHash) }
          : null;
    return (
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-porcelain">{label}</span>
          {confirmed ? <Badge tone="glacier">{kind} on-chain</Badge> : <Badge tone="mist">simulated in app</Badge>}
        </div>
        {confirmed ? (
          <div className="space-y-1 text-xs text-mist">
            <div>
              {confirmed.blockHeight != null ? `block ${confirmed.blockHeight}` : "block confirmation pending"}
              {" · "}
              <span className="num" title={confirmed.txHash}>{shortHash(confirmed.txHash)}</span>
            </div>
            <a href={confirmed.explorerUrl} target="_blank" rel="noreferrer" className="inline-block text-ion underline decoration-ion/40 underline-offset-2 hover:text-porcelain">
              View transaction on preprod explorer
            </a>
            {extraTxHash ? (
              <div>
                prepare tx{" "}
                <a href={explorerTxUrlOf(extraTxHash)} target="_blank" rel="noreferrer" className="num text-ion underline decoration-ion/40 underline-offset-2 hover:text-porcelain" title={extraTxHash}>
                  {shortHash(extraTxHash)}
                </a>
              </div>
            ) : null}
          </div>
        ) : !prerequisite ? (
          <p className="text-xs text-mist">{prerequisiteHint}</p>
        ) : state.kind === "disabled" ? (
          <div>
            <Button variant="secondary" disabled title="On-chain actions are not configured on this server (operator wallet absent).">
              {kind === "fund" ? "Fund on-chain (preprod)" : "Settle on-chain (preprod)"}
            </Button>
            <p className="mt-1 text-xs text-mist">Not configured on this server — an operator wallet is required.</p>
          </div>
        ) : (
          <div className="space-y-1.5">
            <Button
              variant={kind === "fund" && !isVisitor ? "primary" : "secondary"}
              disabled={!can(capability) || state.kind === "pending" || state.kind === "uncertain"}
              title={state.kind === "uncertain" ? "Outcome uncertain — reconcile by tx hash before retrying. Never auto-resubmitted." : roleHint(capability)}
              loading={state.kind === "pending"}
              onClick={() => void driveOnchain(kind, state, setState)}
            >
              {state.kind === "pending" ? `${kind === "fund" ? "Funding" : "Settling"} on-chain…` : kind === "fund" ? "Fund on-chain (preprod)" : "Settle on-chain (preprod)"}
            </Button>
            {state.kind === "failed" ? <p className="text-xs text-ember">{state.message}</p> : null}
            {state.kind === "uncertain" ? (
              <div className="text-xs text-solar">
                <p>{state.message}</p>
                {state.txHash ? (
                  <p className="num mt-1" title={state.txHash}>
                    tx {shortHash(state.txHash)} ·{" "}
                    <a href={explorerTxUrlOf(state.txHash)} target="_blank" rel="noreferrer" className="underline decoration-solar/40 underline-offset-2 hover:text-porcelain">
                      check on explorer
                    </a>
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </div>
    );
  };

  const lifecyclePanel = !c ? null : (
    <div className="w-full rounded-card border border-hairline bg-alloy/25 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="label-micro">On-chain lifecycle · Cardano preprod</span>
      </div>
      <p className="mt-1 text-xs text-mist">
        Engine state stays simulated until an indexer reconciles it; each badge below names only the action actually submitted on-chain.
      </p>
      <div className="mt-3 space-y-4">
        {lifecycleRow(
          "Fund",
          "fund",
          onchainFundState,
          "fund",
          setOnchainFundState,
          c.onchainFundTxHash,
          c.onchainFundBlockHeight,
          Boolean(c.onchainTxHash),
          "Publish on-chain first — there is no script UTxO to fund yet.",
        )}
        {lifecycleRow(
          "Settle",
          "settle_execute",
          onchainSettleState,
          "settle",
          setOnchainSettleState,
          c.onchainSettleTxHash,
          c.onchainSettleBlockHeight,
          Boolean(c.onchainFundTxHash),
          "Fund on-chain first — settlement needs a Funded script UTxO. Repayment is derived server-side as principal + provider yield from the on-chain datum.",
          c.onchainPrepareTxHash,
        )}
      </div>
    </div>
  );

  const actionRow = useMemo(() => {
    if (!c) return null;
    switch (c.status) {
      case "draft": {
        const confirmedTx =
          onchainState.kind === "confirmed"
            ? onchainState
            : c.onchainTxHash
              ? {
                  kind: "confirmed" as const,
                  txHash: c.onchainTxHash,
                  blockHeight: c.onchainBlockHeight ?? null,
                  explorerUrl: explorerTxUrlOf(c.onchainTxHash),
                }
              : null;
        return (
          <div className="w-full space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" disabled={!can("publish")} title={roleHint("publish")} loading={busy === "publish"} onClick={() => void act("publish")}>
                Sign & publish commitment
              </Button>
              <Badge tone="mist">simulated</Badge>
              {!c.onchainTxHash ? (
                <span className="text-xs text-mist">
                  App publish is simulated — no on-chain transaction has been submitted yet.
                </span>
              ) : null}
            </div>
            <div className="rounded-card border border-hairline bg-alloy/25 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="label-micro">On-chain · Cardano preprod</span>
                {confirmedTx ? <Badge tone="glacier">on-chain</Badge> : null}
              </div>
              {confirmedTx ? (
                <div className="mt-2 space-y-1 text-xs text-mist">
                  <div>
                    Published on-chain
                    {confirmedTx.blockHeight != null ? ` · block ${confirmedTx.blockHeight}` : " · block confirmation pending"}
                    {" · "}
                    <span className="num" title={confirmedTx.txHash}>{shortHash(confirmedTx.txHash)}</span>
                  </div>
                  <a
                    href={confirmedTx.explorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block text-ion underline decoration-ion/40 underline-offset-2 hover:text-porcelain"
                  >
                    View transaction on preprod explorer
                  </a>
                </div>
              ) : onchainState.kind === "disabled" ? (
                <div className="mt-2">
                  <Button
                    variant="secondary"
                    disabled
                    title="On-chain publishing is not configured on this server (operator wallet absent)."
                  >
                    Publish on-chain (preprod)
                  </Button>
                  <p className="mt-2 text-xs text-mist">
                    Not configured on this server — an operator wallet is required. The simulated publish above still works.
                  </p>
                </div>
              ) : (
                <div className="mt-2 space-y-2">
                  <Button
                    variant="secondary"
                    disabled={!can("publish") || onchainState.kind === "pending" || onchainState.kind === "uncertain"}
                    title={
                      onchainState.kind === "uncertain"
                        ? "Outcome uncertain — reconcile by tx hash before retrying. Never auto-resubmitted."
                        : roleHint("publish")
                    }
                    loading={onchainState.kind === "pending"}
                    onClick={() => void publishOnchain()}
                  >
                    {onchainState.kind === "pending" ? "Publishing on-chain…" : "Publish on-chain (preprod)"}
                  </Button>
                  {onchainState.kind === "failed" ? (
                    <p className="text-xs text-ember">{onchainState.message}</p>
                  ) : null}
                  {onchainState.kind === "uncertain" ? (
                    <div className="text-xs text-solar">
                      <p>{onchainState.message}</p>
                      {onchainState.txHash ? (
                        <p className="num mt-1" title={onchainState.txHash}>
                          tx {shortHash(onchainState.txHash)} ·{" "}
                          <a
                            href={explorerTxUrlOf(onchainState.txHash)}
                            target="_blank"
                            rel="noreferrer"
                            className="underline decoration-solar/40 underline-offset-2 hover:text-porcelain"
                          >
                            check on explorer
                          </a>
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  {onchainState.kind === "idle" ? (
                    <p className="text-xs text-mist">
                      Locks the collateral at the commitment script on preprod with the server operator wallet (testnet only).
                    </p>
                  ) : null}
                </div>
              )}
            </div>
            {lifecyclePanel}
          </div>
        );
      }
      case "published":
      case "partially_funded":
        return (
          <div className="w-full space-y-3">
            {lifecyclePanel}
            <div className="w-full rounded-card border border-hairline bg-alloy/25 p-4">
            <div className="label-micro">Fund this commitment (Journey B)</div>
            <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <Field label={`Allocation (${c.asset === "ada" ? "ADA" : "tUSDM"})`} hint={`Remaining capacity ${formatAsset(c.targetAmount - c.fundedAmount, c.asset)}`}>
                <Input
                  inputMode="decimal"
                  placeholder="0.00"
                  value={fundAmount}
                  onChange={(e) => setFundAmount(e.target.value)}
                />
              </Field>
              <Field label="Route via pool (optional)">
                <Select value={poolId} onChange={(e) => setPoolId(e.target.value)}>
                  <option value="">Direct reservation</option>
                  {detail?.pools?.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="flex items-end">
                <Button variant={isVisitor ? "primary" : "secondary"} disabled={!can("fund")} title={roleHint("fund")} loading={busy === "fund"} onClick={() => void fund()}>
                  {isVisitor ? "Sign & fund (simulated)" : "Sign & fund (simulated wallet demo)"}
                </Button>
              </div>
            </div>
          </div>
            </div>
        );
      case "funded":
        return (
          <div className="w-full space-y-3">
            {lifecyclePanel}
            <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={!can("attest_repayment")}
              title={roleHint("attest_repayment")}
              loading={busy === "attest_repayment"}
              onClick={() => void act("attest_repayment", { note: "Repayment authorized via settlement oracle demo control." })}
            >
              Attest repayment (oracle)
            </Button>
            <Button
              variant="primary"
              disabled={!can("settle_prepare")}
              title={roleHint("settle_prepare")}
              loading={busy === "settle_prepare"}
              onClick={() => void act("settle_prepare", { repaymentInput: Math.round(c.fundedAmount * 1.05) }, "settlement")}
            >
              Prepare settlement
            </Button>
            <Button variant="ghost" disabled={!can("expire")} title={roleHint("expire")} loading={busy === "expire"} onClick={() => void act("expire")}>
              Force maturity check
            </Button>
          </div>
            </div>
        );
      case "settling":
        return (
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={!can("settle_execute")} title={roleHint("settle_execute")} loading={busy === "settle_execute"} onClick={() => void act("settle_execute", {}, "settlement")}>
              Execute waterfall
            </Button>
          </div>
        );
      case "expired":
        return (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={!can("dispute")} title={roleHint("dispute")} loading={busy === "dispute"} onClick={() => void act("dispute", { note: "Dispute raised from Settlement Network demo control." })}>
              Raise dispute (bond)
            </Button>
            <Button variant="secondary" disabled={!can("late_settlement")} title={roleHint("late_settlement")} loading={busy === "late_settlement"} onClick={() => void act("late_settlement")}>
              Authorize late settlement
            </Button>
          </div>
        );
      case "disputed":
        return (
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={!can("resolve_fulfillment")} title={roleHint("resolve_fulfillment")} loading={busy === "resolve_fulfillment"} onClick={() => void act("resolve_fulfillment")}>
              Resolve to fulfillment
            </Button>
            <Button variant="danger" disabled={!can("recover")} title={roleHint("recover")} loading={busy === "recover"} onClick={() => void act("recover")}>
              Authorize recovery
            </Button>
          </div>
        );
      case "recovery":
        return (
          <Button variant="primary" disabled={!can("refund")} title={roleHint("refund")} loading={busy === "refund"} onClick={() => void act("refund", {}, "settlement")}>
            Execute pro-rata refund
          </Button>
        );
      default:
        return <div className="text-xs text-mist">This commitment is closed; its history remains auditable.</div>;
    }
  }, [c, detail, busy, act, fund, fundAmount, poolId, can, onchainState, publishOnchain, onchainFundState, onchainSettleState, driveOnchain, lifecyclePanel]);

  const body = () => {
    if (loading && !detail) return <SkeletonBlock h={480} />;
    if (!detail || !c) return <ErrorState title="Commitment unavailable" detail={loadError ?? "The protocol index did not return this commitment."} onRetry={() => void load()} />;
    return (
      <div className="space-y-5">
        {/* Actions by state */}
        {actionRow}

        <Panel>
          <SectionHeading title="Position in the protocol" />
          <div className="overflow-x-auto pb-1">
            {["expired", "disputed", "recovery", "refunded"].includes(c.status) ? (
              <FailureStrip current={c.status} />
            ) : (
              <StateStrip current={c.status} />
            )}
          </div>
          <p className="mt-3 text-xs leading-relaxed text-mist">{meta?.note}</p>
        </Panel>

        <Panel>
          <SectionHeading title="Terms" note="What the validator enforces, in plain language." />
          <KV k="Obligation type" v={CATEGORY_LABEL[c.category]} mono={false} />
          <KV k="Target" v={formatAsset(c.targetAmount, c.asset)} />
          <KV k="Funded" v={`${formatAsset(c.fundedAmount, c.asset)} (${((c.fundedAmount / Math.max(c.targetAmount, 1)) * 100).toFixed(0)}%)`} />
          <KV k="Maturity" v={formatDate(c.maturityAt)} />
          <KV k="Funding window" v={`${formatDate(c.fundingWindow.opensAt)} → ${formatDate(c.fundingWindow.closesAt)}`} />
          <KV k="Collateral" v={`${formatAsset(c.collateral.postedAmount, c.collateral.postedAsset)} @ ${formatPct(c.collateral.requiredRatioBps, 0)} required`} />
          <KV k="Risk category" v={<Badge tone={RISK_TONE[c.riskCategory]}>{riskLabel(c.riskCategory)}</Badge>} mono={false} />
          <KV k="Provider yield" v={formatPct(c.fees.providerYieldBps, 2)} />
          <KV k="Originator" v={c.originator.label} mono={false} />
          <KV k="Beneficiary" v={c.beneficiary.label} mono={false} />
        </Panel>

        <Panel>
          <SectionHeading title="Settlement waterfall" note="Deterministic distribution, recomputed from live reservations." />
          <WaterfallTabs full={detail.waterfallPreview.atFullTarget} partial={detail.waterfallPreview.atPartial} />
        </Panel>

        <Panel>
          <SectionHeading title={`Reservations (${detail.reservations.length})`} />
          <DataTable<Reservation>
            columns={[
              { key: "id", header: "Reservation", render: (r) => <span className="num text-xs">{r.id}</span> },
              { key: "providerLabel", header: "Provider" },
              { key: "amount", header: "Amount", align: "right", render: (r) => <span className="num">{formatAsset(r.amount, c.asset, { compact: true })}</span> },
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
            ]}
            rows={detail.reservations}
            rowKey={(r) => r.id}
          />
        </Panel>

        <Panel>
          <SectionHeading
            title="Evidence & attestations"
            note="Hashes prove publication, not truth. Oracle facts carry counterparty risk."
            action={
              <Button size="sm" variant="secondary" onClick={exportBundle} title="Download a JSON bundle: commitment, reservations, evidence, attestations and waterfall projections">
                Export evidence bundle
              </Button>
            }
          />
          {c.evidence.length === 0 && c.attestations.length === 0 ? (
            <p className="text-xs text-mist">No evidence published yet.</p>
          ) : (
            <div className="space-y-2">
              {c.evidence.map((e) => (
                <div key={e.id} className="rounded-card border border-hairline bg-alloy/20 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[13px] text-porcelain">{e.label}</span>
                    <Badge tone={e.disclosedTo === "public" ? "glacier" : "ion"}>{e.disclosedTo}</Badge>
                  </div>
                  <div className="num mt-1 text-2xs text-mist">
                    sha256 {shortHash(e.sha256, 10)} · {timeAgo(e.publishedAt)} · tx {shortHash(e.txHash)}
                  </div>
                </div>
              ))}
              {c.attestations.map((a) => (
                <div
                  key={a.id}
                  className={`rounded-card border px-3 py-2.5 ${
                    a.status === "disputed"
                      ? "border-ember/40 bg-ember/5"
                      : "border-glacier/30 bg-glacier/5"
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[13px] text-porcelain">{a.claim}</span>
                    <Badge tone={a.status === "attested" ? "glacier" : a.status === "disputed" ? "ember" : "solar"}>{a.status}</Badge>
                  </div>
                  <div className="num mt-1 text-2xs text-mist">
                    {a.issuer.replace("_", " ")} · {a.subject} · {timeAgo(a.issuedAt)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        {detail.graphNeighbors.length > 0 ? (
          <Panel>
            <SectionHeading title="Commitment graph links" note="Dependencies gate settlement." />
            <div className="space-y-2">
              {detail.graphNeighbors.map((n) => (
                <div key={n.id} className="flex items-center justify-between rounded-card border border-hairline bg-alloy/20 px-3 py-2">
                  <div>
                    <span className="num text-2xs text-mist">{n.id}</span>
                    <div className="text-[13px] text-porcelain">{n.title}</div>
                  </div>
                  <Badge tone={STATUS_META[n.status].tone}>{STATUS_META[n.status].label}</Badge>
                </div>
              ))}
            </div>
          </Panel>
        ) : null}

        <Panel>
          <SectionHeading title={`Transaction history (${c.txs.length})`} />
          {c.txs.length === 0 ? (
            <p className="text-xs text-mist">No transactions yet - this commitment has not been published.</p>
          ) : (
            <div className="space-y-1.5">
              {c.txs.map((t, i) => (
                <motion.div
                  key={t.txHash + i}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="flex items-center justify-between gap-3 border-b border-hairline/50 py-2 text-xs last:border-0"
                >
                  <span className="text-mist">{t.purpose.replace("_", " ")}</span>
                  <span className="num text-mist">
                    {shortHash(t.txHash)} · fee {formatAsset(t.feeLovelace, "ada", { decimals: 2 })} ·{" "}
                    {t.source === "chain" ? `block ${t.blockHeight}` : "local record"}
                  </span>
                </motion.div>
              ))}
            </div>
          )}
        </Panel>
      </div>
    );
  };

  return (
    <Drawer
      open={commitmentId !== null}
      onClose={onClose}
      title={c ? c.title : "Commitment"}
      subtitle={c ? `${c.id} · ${c.orgName}` : "Loading"}
    >
      {body()}
    </Drawer>
  );
}
