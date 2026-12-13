import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/server/authz";
import { readSessionFromRequest, type SessionPayload } from "@/server/session";
import { clientIp, rateLimit } from "@/server/rate-limit";
import { withProtocolLock } from "@/server/lock";
import { getCommitment, getReservations } from "@/server/engine";
import { commitmentEventEmail } from "@/server/email";
import { getState, persist, pushEvent } from "@/server/store";
import { explorerTxUrl } from "@/server/chain/genesis";
import { isOperatorWalletConfigured } from "@/server/chain/operator-wallet";
import { engineFullRepayment, OnchainMappingError } from "@/server/chain/commitment-data";
import { PublishError } from "@/server/chain/publish";
import {
  settleCommitmentOnChain,
  type SettleOnchainOutcome,
} from "@/server/chain/lifecycle";
import { logger } from "@/server/logger";

export const dynamic = "force-dynamic";

const log = logger("chain:settle");

const bodySchema = z.object({
  commitmentId: z.string().regex(/^CM-[A-Z0-9]{4,10}$/),
  repaymentLovelace: z.number().int().positive().safe().optional(),
});

/**
 * POST /api/chain/settle — settle a previously funded on-chain
 * commitment on Cardano preprod (PrepareSettle locked-nonce waterfall,
 * then ExecuteSettle). Mirrors /api/chain/publish guards: 404 when the
 * operator wallet is unconfigured (before any provider construction),
 * 403 capability/org, 409 already settled, staged errors with
 * submit_uncertain never auto-resubmitted. Repayment, when supplied,
 * must be an integer equal to full repayment (principal + provider
 * yield) — below that is rejected before building; the validator
 * requires exact equality on-chain. Waterfall summary uses the same
 * deterministic math as the TS engine waterfall. Engine transitions
 * are unchanged; records are additive.
 */
export async function POST(req: NextRequest) {
  const rl = rateLimit(`chain-settle:${clientIp(req)}`, { limit: 10, windowMs: 60_000 });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: "Too many on-chain settle attempts; slow down." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } },
    );
  }
  if (!isOperatorWalletConfigured()) {
    return NextResponse.json(
      { error: "not_found", message: "On-chain settlement is not configured on this server. Set RHSTRA_OPERATOR_MNEMONIC " +
        "(or RHSTRA_OPERATOR_WALLET_FILE) plus KOIOS_PREPROD_KEY/DEMETER_KEY in the server environment (Render dashboard env vars)." },
      { status: 404 },
    );
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", message: "commitmentId (CM-XXXXXX) is required; repaymentLovelace must be a positive integer when supplied." },
      { status: 400 },
    );
  }
  const { commitmentId, repaymentLovelace } = parsed.data;

  let session: SessionPayload;
  try {
    session = requireCapability(readSessionFromRequest(req), "settle_execute");
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Sign in required.";
    return NextResponse.json({ error: "forbidden_role", message: msg }, { status: 403 });
  }

  let commitment;
  try {
    commitment = getCommitment(commitmentId);
  } catch {
    return NextResponse.json(
      { error: "not_found", message: `Commitment ${commitmentId} not found.` },
      { status: 404 },
    );
  }
  // No org scope here, mirroring the engine actions route: org scope
  // applies to member publish/fund only; the settlement oracle serves
  // commitments across organizations (settle_execute is oracle-only).
  if (!commitment.onchainTxHash) {
    return NextResponse.json(
      {
        error: "not_published_onchain",
        message: `Commitment ${commitment.id} has no on-chain publish record; POST /api/chain/publish first.`,
      },
      { status: 422 },
    );
  }
  if (!commitment.onchainFundTxHash) {
    return NextResponse.json(
      {
        error: "not_funded_onchain",
        message: `Commitment ${commitment.id} has no on-chain fund record; POST /api/chain/fund first.`,
      },
      { status: 422 },
    );
  }
  if (commitment.onchainSettleTxHash) {
    return NextResponse.json(
      {
        error: "already_settled_onchain",
        message: `Commitment ${commitment.id} already has an on-chain settle tx.`,
        txHash: commitment.onchainSettleTxHash,
        blockHeight: commitment.onchainSettleBlockHeight ?? null,
        explorerUrl: explorerTxUrl(commitment.onchainSettleTxHash),
      },
      { status: 409 },
    );
  }

  const reservations = getReservations(commitmentId);
  if (repaymentLovelace !== undefined) {
    let minimum: bigint;
    try {
      minimum = engineFullRepayment(reservations);
    } catch (e) {
      const msg = e instanceof OnchainMappingError ? e.message : "Invalid reservation amounts.";
      return NextResponse.json({ error: "invalid_amount", message: msg }, { status: 422 });
    }
    if (minimum > 0n && BigInt(repaymentLovelace) < minimum) {
      return NextResponse.json(
        {
          error: "repayment_below_minimum",
          message: `repaymentLovelace ${repaymentLovelace} is below the required minimum ${minimum.toString()} (principal + provider yield from engine reservations).`,
          requiredMinimumLovelace: Number(minimum),
        },
        { status: 422 },
      );
    }
  }

  let settled: SettleOnchainOutcome;
  try {
    settled = await settleCommitmentOnChain({
      commitment,
      reservations,
      repaymentLovelace,
    });
  } catch (e) {
    if (e instanceof OnchainMappingError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: 422 });
    }
    if (e instanceof PublishError) {
      if (e.stage === "provider") {
        log.warn("on-chain settle provider failure", { commitmentId });
        return NextResponse.json(
          { error: "chain_provider_unavailable", message: "The chain provider rejected the request (authentication or availability). Check provider configuration and retry." },
          { status: 503 },
        );
      }
      if (e.stage === "submit") {
        log.warn("on-chain settle submission uncertain", { commitmentId, hasTxHash: Boolean(e.txHash) });
        return NextResponse.json(
          {
            error: "submit_uncertain",
            message:
              "Submission outcome is uncertain — the transaction may already be on-chain. " +
              "Do not resubmit. Reconcile by checking the tx hash in a preprod explorer, then reload this commitment.",
            txHash: e.txHash ?? null,
          },
          { status: 502 },
        );
      }
      log.warn("on-chain settle build failed", { commitmentId, stage: e.stage });
      return NextResponse.json({ error: "chain_build_failed", message: e.message }, { status: 502 });
    }
    log.error("on-chain settle crashed", { commitmentId, err: String(e).slice(0, 300) });
    return NextResponse.json({ error: "internal", message: "On-chain settlement failed unexpectedly." }, { status: 500 });
  }

  const { executeStep } = settled;
  const recorded = await withProtocolLock(async () => {
    const c = getState().commitments.find((x) => x.id === commitmentId);
    if (!c) return null;
    if (c.onchainSettleTxHash) {
      return { duplicate: true as const, existingTxHash: c.onchainSettleTxHash };
    }
    for (const step of settled.steps) {
      c.txs.push({
        purpose: step.action === "prepareSettle" ? "settle_prepare" : "settle_execute",
        txHash: step.txHash,
        feeLovelace: step.feeLovelace,
        blockHeight: step.blockHeight ?? 0,
        slot: step.slot ?? 0,
        at: Date.now(),
        status: step.blockHeight != null ? "confirmed" : "submitted",
        source: "chain",
      });
    }
    if (settled.prepareStep) c.onchainPrepareTxHash = settled.prepareStep.txHash;
    c.onchainSettleTxHash = executeStep.txHash;
    c.onchainSettleBlockHeight = executeStep.blockHeight ?? undefined;
    c.onchainSettledAt = Date.now();
    c.onchainWaterfallSummary = settled.summary;
    c.onchainScriptAddress = settled.scriptAddress;
    persist();
    pushEvent({
      at: Date.now(),
      type: "commitment.chain_settled",
      summary: `${c.id} settled on-chain on preprod (tx ${executeStep.txHash.slice(0, 12)}…).`,
      severity: "info",
      commitmentId: c.id,
      actor: "settlement_oracle",
    });
    return { duplicate: false as const };
  });

  if (!recorded) {
    return NextResponse.json(
      { error: "not_found", message: `Commitment ${commitmentId} not found.`, txHash: executeStep.txHash, explorerUrl: explorerTxUrl(executeStep.txHash) },
      { status: 404 },
    );
  }
  if (recorded.duplicate) {
    return NextResponse.json(
      {
        error: "already_settled_onchain",
        message: "This commitment was already settled on-chain by a concurrent request.",
        txHash: recorded.existingTxHash,
        explorerUrl: explorerTxUrl(recorded.existingTxHash),
        submittedTxHash: executeStep.txHash,
      },
      { status: 409 },
    );
  }

  void commitmentEventEmail("settled", {
    id: commitmentId,
    title: getCommitment(commitmentId)?.title ?? commitmentId,
    orgId: getCommitment(commitmentId)?.orgId ?? "",
    orgName: getCommitment(commitmentId)?.orgName,
    txHash: executeStep.txHash,
    amountAda: (Number(settled.repaymentLovelace) / 1_000_000).toString(),
  }).catch(() => {});
  log.info("commitment settled on-chain", { commitmentId, blockHeight: executeStep.blockHeight ?? undefined });
  return NextResponse.json({
    ok: true,
    commitmentId,
    txHash: executeStep.txHash,
    blockHeight: executeStep.blockHeight,
    slot: executeStep.slot,
    scriptAddress: settled.scriptAddress,
    network: "preprod",
    explorerUrl: explorerTxUrl(executeStep.txHash),
    prepareTxHash: settled.prepareStep?.txHash ?? null,
    prepareBlockHeight: settled.prepareStep?.blockHeight ?? null,
    prepareExplorerUrl: settled.prepareStep ? explorerTxUrl(settled.prepareStep.txHash) : null,
    repaymentLovelace: settled.repaymentLovelace,
    waterfall: settled.summary,
    steps: settled.steps.map((s) => ({
      action: s.action,
      txHash: s.txHash,
      blockHeight: s.blockHeight,
      explorerUrl: explorerTxUrl(s.txHash),
    })),
    message:
      executeStep.blockHeight != null
        ? "Commitment settled on-chain and confirmed in a block."
        : "Commitment settled on-chain; block confirmation still pending. Reconcile by tx hash in the explorer.",
  });
}
