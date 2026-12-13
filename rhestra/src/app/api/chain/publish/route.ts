import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability, requireOrgScope } from "@/server/authz";
import { readSessionFromRequest, type SessionPayload } from "@/server/session";
import { clientIp, rateLimit } from "@/server/rate-limit";
import { withProtocolLock } from "@/server/lock";
import { getCommitment, getParams, getReservations } from "@/server/engine";
import { getState, persist, pushEvent } from "@/server/store";
import { explorerTxUrl } from "@/server/chain/genesis";
import { isOperatorWalletConfigured } from "@/server/chain/operator-wallet";
import {
  OnchainMappingError,
  PublishError,
  publishCommitmentOnChain,
  type OnchainPublishOutcome,
} from "@/server/chain/publish";
import { logger } from "@/server/logger";
import { commitmentEventEmail } from "@/server/email";
import { assertCanPublish, EntitlementError } from "@/server/entitlements";

export const dynamic = "force-dynamic";

const log = logger("chain:publish");

const bodySchema = z.object({
  commitmentId: z.string().regex(/^CM-[A-Z0-9]{4,10}$/),
});

/**
 * POST /api/chain/publish — publish an engine Draft commitment ON-CHAIN
 * to Cardano preprod with the server operator wallet.
 *
 * Layering mirrors the commitment action routes: rate limit -> feature
 * gate -> session/RBAC (publish capability) -> org scope -> zod ->
 * network submit (outside the protocol lock) -> lock only to stamp the
 * record. The TS engine state machine is untouched: the commitment
 * stays `draft` in-engine; the on-chain record is additive
 * (onchainTxHash + a `publish` ChainTxRef).
 *
 * Guards:
 * - Operator wallet not configured -> 404 {error:"not_found"} (feature
 *   disabled, same shape as the demo-session gate). Checked before any
 *   wallet/provider construction.
 * - Provider auth failure -> 503. Build/sign failure -> 502. Submission
 *   outcome uncertain -> 502 {error:"submit_uncertain"} with reconcile
 *   guidance; the client must never auto-resubmit.
 * - Already published on-chain -> 409. Non-Draft -> 422.
 * Secrets are never echoed in responses or logs.
 */
export async function POST(req: NextRequest) {
  const rl = rateLimit(`chain-publish:${clientIp(req)}`, { limit: 10, windowMs: 60_000 });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: "Too many on-chain publish attempts; slow down." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }
  if (!isOperatorWalletConfigured()) {
    return NextResponse.json(
      { error: "not_found", message: "On-chain publishing is not configured on this server. Set RHSTRA_OPERATOR_MNEMONIC " +
        "(or RHSTRA_OPERATOR_WALLET_FILE) plus KOIOS_PREPROD_KEY/DEMETER_KEY in the server environment (Render dashboard env vars)." },
      { status: 404 }
    );
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", message: "commitmentId (CM-XXXXXX) is required." },
      { status: 400 }
    );
  }
  const { commitmentId } = parsed.data;

  let session: SessionPayload;
  try {
    session = requireCapability(readSessionFromRequest(req), "publish");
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
      { status: 404 }
    );
  }
  try {
    requireOrgScope(session, commitment.orgId);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Forbidden.";
    return NextResponse.json({ error: "forbidden_role", message: msg }, { status: 403 });
  }
  try {
    assertCanPublish(commitment.orgId);
  } catch (e) {
    if (e instanceof EntitlementError) {
      return NextResponse.json(
        { error: "entitlement_required", code: e.code, message: e.message },
        { status: 403 }
      );
    }
    throw e;
  }
  if (commitment.status !== "draft") {
    return NextResponse.json(
      {
        error: "invalid_state",
        message: `Only Draft commitments can be published on-chain; ${commitment.id} is ${commitment.status}.`,
      },
      { status: 422 }
    );
  }
  if (commitment.onchainTxHash) {
    return NextResponse.json(
      {
        error: "already_published_onchain",
        message: `Commitment ${commitment.id} already has an on-chain publish tx.`,
        txHash: commitment.onchainTxHash,
        blockHeight: commitment.onchainBlockHeight ?? null,
        explorerUrl: explorerTxUrl(commitment.onchainTxHash),
      },
      { status: 409 }
    );
  }

  let published: OnchainPublishOutcome;
  try {
    published = await publishCommitmentOnChain({
      commitment,
      reservations: getReservations(commitmentId),
      params: getParams(),
    });
  } catch (e) {
    if (e instanceof OnchainMappingError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: 422 });
    }
    if (e instanceof PublishError) {
      if (e.stage === "provider") {
        log.warn("on-chain publish provider failure", { commitmentId });
        return NextResponse.json(
          {
            error: "chain_provider_unavailable",
            message: "The chain provider rejected the request (authentication or availability). Check provider configuration and retry.",
          },
          { status: 503 }
        );
      }
      if (e.stage === "submit") {
        log.warn("on-chain publish submission uncertain", { commitmentId, hasTxHash: Boolean(e.txHash) });
        return NextResponse.json(
          {
            error: "submit_uncertain",
            message:
              "Submission outcome is uncertain — the transaction may already be on-chain. " +
              "Do not resubmit. Reconcile by checking the tx hash in a preprod explorer, then reload this commitment.",
            txHash: e.txHash ?? null,
          },
          { status: 502 }
        );
      }
      log.warn("on-chain publish build failed", { commitmentId, stage: e.stage });
      return NextResponse.json(
        { error: "chain_build_failed", message: e.message },
        { status: 502 }
      );
    }
    log.error("on-chain publish crashed", { commitmentId, err: String(e).slice(0, 300) });
    return NextResponse.json(
      { error: "internal", message: "On-chain publishing failed unexpectedly." },
      { status: 500 }
    );
  }

  const { result, block } = published;
  const recorded = await withProtocolLock(async () => {
    const c = getState().commitments.find((x) => x.id === commitmentId);
    if (!c) return null;
    if (c.onchainTxHash) {
      // A concurrent publish won the race while we were submitting; the
      // other record stands. (Both txs may exist on-chain; surfaced in
      // the response so an operator can reconcile.)
      return { duplicate: true as const, existingTxHash: c.onchainTxHash };
    }
    c.onchainTxHash = result.txHash;
    c.onchainBlockHeight = block.blockHeight ?? undefined;
    c.onchainPublishedAt = Date.now();
    c.onchainScriptAddress = result.scriptAddress;
    c.txs.push({
      purpose: "publish",
      txHash: result.txHash,
      feeLovelace: result.feeLovelace,
      blockHeight: block.blockHeight ?? 0,
      slot: block.slot ?? 0,
      at: Date.now(),
      status: block.blockHeight != null ? "confirmed" : "submitted",
      source: "chain",
    });
    persist();
    pushEvent({
      at: Date.now(),
      type: "commitment.chain_published",
      summary: `${c.id} published on-chain to preprod (tx ${result.txHash.slice(0, 12)}…).`,
      severity: "info",
      commitmentId: c.id,
      actor: "originator",
    });
    return { duplicate: false as const };
  });

  if (!recorded) {
    return NextResponse.json(
      {
        error: "not_found",
        message: `Commitment ${commitmentId} not found.`,
        txHash: result.txHash,
        explorerUrl: explorerTxUrl(result.txHash),
      },
      { status: 404 }
    );
  }
  if (recorded.duplicate) {
    return NextResponse.json(
      {
        error: "already_published_onchain",
        message: "This commitment was already published on-chain by a concurrent request.",
        txHash: recorded.existingTxHash,
        explorerUrl: explorerTxUrl(recorded.existingTxHash),
        submittedTxHash: result.txHash,
      },
      { status: 409 }
    );
  }

  void commitmentEventEmail("published", {
    id: commitmentId,
    title: getCommitment(commitmentId)?.title ?? commitmentId,
    orgId: getCommitment(commitmentId)?.orgId ?? "",
    orgName: getCommitment(commitmentId)?.orgName,
    txHash: result.txHash,
  }).catch(() => {});
  log.info("commitment published on-chain", {
    commitmentId,
    blockHeight: block.blockHeight ?? undefined,
  });
  return NextResponse.json({
    ok: true,
    commitmentId,
    txHash: result.txHash,
    blockHeight: block.blockHeight,
    slot: block.slot,
    scriptAddress: result.scriptAddress,
    network: "preprod",
    explorerUrl: explorerTxUrl(result.txHash),
    message:
      block.blockHeight != null
        ? "Commitment published on-chain and confirmed in a block."
        : "Commitment submitted on-chain; block confirmation still pending. Reconcile by tx hash in the explorer.",
  });
}
