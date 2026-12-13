import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability, requireOrgScope } from "@/server/authz";
import { readSessionFromRequest, type SessionPayload } from "@/server/session";
import { clientIp, rateLimit } from "@/server/rate-limit";
import { withProtocolLock } from "@/server/lock";
import { getCommitment, getReservations } from "@/server/engine";
import { commitmentEventEmail } from "@/server/email";
import { getState, persist, pushEvent } from "@/server/store";
import { explorerTxUrl } from "@/server/chain/genesis";
import { isOperatorWalletConfigured } from "@/server/chain/operator-wallet";
import { OnchainMappingError } from "@/server/chain/commitment-data";
import { PublishError } from "@/server/chain/publish";
import {
  fundCommitmentOnChain,
  type FundOnchainOutcome,
} from "@/server/chain/lifecycle";
import { logger } from "@/server/logger";
import { assertPaidPlan, EntitlementError } from "@/server/entitlements";

export const dynamic = "force-dynamic";

const log = logger("chain:fund");

const bodySchema = z.object({
  commitmentId: z.string().regex(/^CM-[A-Z0-9]{4,10}$/),
  reservationId: z.string().min(1).max(64).optional(),
  amountLovelace: z.number().int().positive().safe().optional(),
  yieldBps: z.number().int().min(0).max(50_000).safe().optional(),
  poolId: z.string().max(120).optional(),
});

/**
 * POST /api/chain/fund — fund a previously on-chain-published commitment
 * on Cardano preprod with the server operator wallet (FundCommitment /
 * CompleteFunding spend; a Draft lock is first activated via the
 * PublishCommitment spend). Mirrors /api/chain/publish guards: 404
 * when the operator wallet is unconfigured (checked before any
 * provider construction), 403 capability/org, 409 already funded,
 * staged build/sign/submit_uncertain errors (never auto-resubmit).
 * Engine state machine untouched: additive records only.
 */
export async function POST(req: NextRequest) {
  const rl = rateLimit(`chain-fund:${clientIp(req)}`, { limit: 10, windowMs: 60_000 });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: "Too many on-chain fund attempts; slow down." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } },
    );
  }
  if (!isOperatorWalletConfigured()) {
    return NextResponse.json(
      { error: "not_found", message: "On-chain funding is not configured on this server. Set RHSTRA_OPERATOR_MNEMONIC " +
        "(or RHSTRA_OPERATOR_WALLET_FILE) plus KOIOS_PREPROD_KEY/DEMETER_KEY in the server environment (Render dashboard env vars)." },
      { status: 404 },
    );
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", message: "commitmentId (CM-XXXXXX) is required; amountLovelace/yieldBps must be integers when supplied." },
      { status: 400 },
    );
  }
  const { commitmentId, reservationId, amountLovelace, yieldBps, poolId } = parsed.data;

  let session: SessionPayload;
  try {
    session = requireCapability(readSessionFromRequest(req), "fund");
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
  try {
    requireOrgScope(session, commitment.orgId);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Forbidden.";
    return NextResponse.json({ error: "forbidden_role", message: msg }, { status: 403 });
  }
  try {
    assertPaidPlan(commitment.orgId);
  } catch (e) {
    if (e instanceof EntitlementError) {
      return NextResponse.json(
        { error: "entitlement_required", code: e.code, message: e.message },
        { status: 403 }
      );
    }
    throw e;
  }
  if (!commitment.onchainTxHash) {
    return NextResponse.json(
      {
        error: "not_published_onchain",
        message: `Commitment ${commitment.id} has no on-chain publish record; POST /api/chain/publish first.`,
      },
      { status: 422 },
    );
  }
  if (commitment.onchainFundTxHash) {
    return NextResponse.json(
      {
        error: "already_funded_onchain",
        message: `Commitment ${commitment.id} already has an on-chain fund tx.`,
        txHash: commitment.onchainFundTxHash,
        blockHeight: commitment.onchainFundBlockHeight ?? null,
        explorerUrl: explorerTxUrl(commitment.onchainFundTxHash),
      },
      { status: 409 },
    );
  }

  let funded: FundOnchainOutcome;
  try {
    funded = await fundCommitmentOnChain({
      commitment,
      reservations: getReservations(commitmentId),
      funding: { reservationId, amountLovelace, yieldBps, poolId },
    });
  } catch (e) {
    if (e instanceof OnchainMappingError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: 422 });
    }
    if (e instanceof PublishError) {
      if (e.stage === "provider") {
        log.warn("on-chain fund provider failure", { commitmentId });
        return NextResponse.json(
          { error: "chain_provider_unavailable", message: "The chain provider rejected the request (authentication or availability). Check provider configuration and retry." },
          { status: 503 },
        );
      }
      if (e.stage === "submit") {
        log.warn("on-chain fund submission uncertain", { commitmentId, hasTxHash: Boolean(e.txHash) });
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
      log.warn("on-chain fund build failed", { commitmentId, stage: e.stage });
      return NextResponse.json({ error: "chain_build_failed", message: e.message }, { status: 502 });
    }
    log.error("on-chain fund crashed", { commitmentId, err: String(e).slice(0, 300) });
    return NextResponse.json({ error: "internal", message: "On-chain funding failed unexpectedly." }, { status: 500 });
  }

  const { fundStep } = funded;
  const recorded = await withProtocolLock(async () => {
    const c = getState().commitments.find((x) => x.id === commitmentId);
    if (!c) return null;
    if (c.onchainFundTxHash) {
      return { duplicate: true as const, existingTxHash: c.onchainFundTxHash };
    }
    for (const step of funded.steps) {
      c.txs.push({
        purpose: step.action === "activate" ? "onchain_publish" : "fund",
        txHash: step.txHash,
        feeLovelace: step.feeLovelace,
        blockHeight: step.blockHeight ?? 0,
        slot: step.slot ?? 0,
        at: Date.now(),
        status: step.blockHeight != null ? "confirmed" : "submitted",
        source: "chain",
      });
    }
    c.onchainFundTxHash = fundStep.txHash;
    c.onchainFundBlockHeight = fundStep.blockHeight ?? undefined;
    c.onchainFundedAt = Date.now();
    c.onchainScriptAddress = funded.scriptAddress;
    persist();
    pushEvent({
      at: Date.now(),
      type: "commitment.chain_funded",
      summary: `${c.id} funded on-chain on preprod (tx ${fundStep.txHash.slice(0, 12)}…).`,
      severity: "info",
      commitmentId: c.id,
      actor: "provider",
    });
    return { duplicate: false as const };
  });

  if (!recorded) {
    return NextResponse.json(
      { error: "not_found", message: `Commitment ${commitmentId} not found.`, txHash: fundStep.txHash, explorerUrl: explorerTxUrl(fundStep.txHash) },
      { status: 404 },
    );
  }
  if (recorded.duplicate) {
    return NextResponse.json(
      {
        error: "already_funded_onchain",
        message: "This commitment was already funded on-chain by a concurrent request.",
        txHash: recorded.existingTxHash,
        explorerUrl: explorerTxUrl(recorded.existingTxHash),
        submittedTxHash: fundStep.txHash,
      },
      { status: 409 },
    );
  }

  void commitmentEventEmail("funded", {
    id: commitmentId,
    title: getCommitment(commitmentId)?.title ?? commitmentId,
    orgId: getCommitment(commitmentId)?.orgId ?? "",
    orgName: getCommitment(commitmentId)?.orgName,
    txHash: fundStep.txHash,
    amountAda: (Number(funded.amountLovelace) / 1_000_000).toString(),
  }).catch(() => {});
  log.info("commitment funded on-chain", { commitmentId, blockHeight: fundStep.blockHeight ?? undefined });
  return NextResponse.json({
    ok: true,
    commitmentId,
    txHash: fundStep.txHash,
    blockHeight: fundStep.blockHeight,
    slot: fundStep.slot,
    scriptAddress: funded.scriptAddress,
    network: "preprod",
    explorerUrl: explorerTxUrl(fundStep.txHash),
    activateTxHash: funded.activateStep?.txHash ?? null,
    activateBlockHeight: funded.activateStep?.blockHeight ?? null,
    completing: funded.completing,
    amountLovelace: funded.amountLovelace,
    steps: funded.steps.map((s) => ({
      action: s.action,
      txHash: s.txHash,
      blockHeight: s.blockHeight,
      explorerUrl: explorerTxUrl(s.txHash),
    })),
    message:
      fundStep.blockHeight != null
        ? "Commitment funded on-chain and confirmed in a block."
        : "Commitment funded on-chain; block confirmation still pending. Reconcile by tx hash in the explorer.",
  });
}
