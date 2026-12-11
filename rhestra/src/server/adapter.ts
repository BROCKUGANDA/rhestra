import type {
  Commitment,
  Reservation,
  WaterfallResult,
} from "@/lib/protocol/types";
import {
  executeSettlement,
  prepareSettlement,
  previewWaterfall,
  ProtocolError,
} from "./engine";
import { getChain, getState, refreshChain } from "./store";
import type { ChainState } from "@/lib/protocol/types";

/**
 * Typed adapter seam (per the architecture brief: "do not hardwire the platform").
 *
 * The application never calls the chain directly for settlement flows; it
 * programs against SettlementProvider. Chain *reads* (tip/slot/epoch) go
 * through getChainSnapshot(), backed by the Koios preprod read adapter when
 * configured (KOIOS_PREPROD_KEY / RHESTRA_CHAIN_MODE=preprod) and by ChainSim
 * otherwise — reads never fake "preprod" on failure. Settlement *writes*
 * are still simulated until a write adapter lands; pointing RHESTRA at a
 * live Yaci devnet means implementing those methods — nothing else changes.
 * The adapter can never alter protocol rules: the state machine and waterfall
 * live behind it.
 * (Hosted Blockfrost preprod is not used: it shuts down 2026-12-30.)
 */

export interface SettlementRequest {
  commitmentId: string;
  repaymentInput: number;
  note?: string;
}

export interface PreparedSettlement {
  commitmentId: string;
  waterfall: WaterfallResult;
  settlementNonce: string;
  validUntilSlot: number;
}

export interface SignedTransaction {
  txHash: string;
  purpose: string;
}

export interface SubmissionResult {
  accepted: boolean;
  txHash?: string;
  blockHeight?: number;
  slot?: number;
  error?: string;
}

export type SettlementStatusKind = "prepared" | "executed" | "failed" | "unknown";

export interface SettlementStatus {
  kind: SettlementStatusKind;
  commitmentId: string;
  txHash?: string;
  detail: string;
}

export interface ReconciliationResult {
  reference: string;
  matched: boolean;
  lines: number;
  total: number;
  asset: Commitment["asset"];
  note: string;
}

export interface SettlementProvider {
  prepare(request: SettlementRequest): Promise<PreparedSettlement>;
  submit(transaction: SignedTransaction): Promise<SubmissionResult>;
  getStatus(txHash: string): Promise<SettlementStatus>;
  reconcile(reference: string): Promise<ReconciliationResult>;
  /** Chain tip snapshot: live Koios preprod reads when configured, else simulated. */
  getChainSnapshot(): Promise<ChainState>;
}

class SimulatedChainAdapter implements SettlementProvider {
  async prepare(request: SettlementRequest): Promise<PreparedSettlement> {
    const result = prepareSettlement(request.commitmentId, request.repaymentInput);
    const c = getState().commitments.find((x) => x.id === request.commitmentId)!;
    return {
      commitmentId: request.commitmentId,
      waterfall: result.waterfall ?? previewWaterfall(request.commitmentId, request.repaymentInput),
      settlementNonce: c.settlementNonce ?? `${request.commitmentId}:prepared`,
      validUntilSlot: getChain().slot + 240,
    };
  }

  async submit(transaction: SignedTransaction): Promise<SubmissionResult> {
    const chain = getChain();
    return {
      accepted: true,
      txHash: transaction.txHash,
      blockHeight: chain.blockHeight,
      slot: chain.slot,
    };
  }

  async getStatus(txHash: string): Promise<SettlementStatus> {
    const s = getState();
    for (const c of s.commitments) {
      const tx = c.txs.find((t) => t.txHash === txHash);
      if (tx) {
        return {
          kind:
            tx.purpose === "settle_execute"
              ? "executed"
              : tx.purpose === "settle_prepare"
                ? "prepared"
                : "failed",
          commitmentId: c.id,
          txHash,
          detail: `Recorded as ${tx.purpose} at block ${tx.blockHeight}.`,
        };
      }
    }
    return { kind: "unknown", commitmentId: "", txHash, detail: "Not indexed yet." };
  }

  async reconcile(reference: string): Promise<ReconciliationResult> {
    const s = getState();
    const c = s.commitments.find((x) => x.id === reference);
    if (!c) {
      return {
        reference,
        matched: false,
        lines: 0,
        total: 0,
        asset: "ada",
        note: "Reference not found in protocol index.",
      };
    }
    const wf = previewWaterfall(reference, c.fundedAmount);
    return {
      reference,
      matched: wf.conservation.difference === 0,
      lines: wf.lines.length,
      total: wf.conservation.allocated,
      asset: wf.asset,
      note: "Waterfall recomputed from live reservations; conservation verified.",
    };
  }

  async getChainSnapshot(): Promise<ChainState> {
    return refreshChain();
  }
}

export function settlementProvider(): SettlementProvider {
  return new SimulatedChainAdapter();
}

export { ProtocolError };
