import { createHash } from "crypto";
import type { ChainState, ChainTxRef } from "@/lib/protocol/types";

/**
 * Preprod-shaped chain simulator.
 *
 * Mirrors the observable surface of Cardano preprod - slot progression,
 * epoch length, block cadence, tx fees - so the off-chain product is built
 * against the exact interfaces a real adapter (Blockfrost, Koios, Yaci)
 * would expose. Slots advance at 1/s; blocks arrive every 20 slots.
 */
const SLOT_MS = 1000;
const BLOCK_SLOTS = 20;
/** Cardano epoch length: 432000 slots (5 days at 1s slots on preprod). */
const EPOCH_SLOTS = 432_000;

export interface LiveTip {
  slot: number;
  blockHeight: number;
  epoch: number;
  network?: "preprod" | "mainnet";
}

export class ChainSim {
  private readonly startedAt: number;
  private readonly baseSlot: number;
  private readonly baseBlock: number;
  private _txCount = 0;


  /** Last successful live (Koios preprod) tip; null => simulated. */
  private live: (LiveTip & { fetchedAt: number }) | null = null;

  /** Apply a live tip read. Slot keeps ticking at 1/s between refreshes. */
  applyLiveTip(tip: LiveTip): void {
    this.live = { ...tip, fetchedAt: Date.now() };
  }

  clearLiveTip(): void {
    this.live = null;
  }

  get isLive(): boolean {
    return this.live !== null;
  }
  readonly network: "preprod" | "mainnet";
  constructor(opts?: { startedAt?: number; baseSlot?: number; baseBlock?: number; network?: "preprod" | "mainnet" }) {
    this.startedAt = opts?.startedAt ?? Date.now();
    this.baseSlot = opts?.baseSlot ?? 64_800_000;
    this.baseBlock = opts?.baseBlock ?? 2_914_405;
    this.network = opts?.network ?? "preprod";
  }

  get slot(): number {
    if (this.live) {
      return this.live.slot + Math.floor((Date.now() - this.live.fetchedAt) / SLOT_MS);
    }
    return this.baseSlot + Math.floor((Date.now() - this.startedAt) / SLOT_MS);
  }

  get blockHeight(): number {
    if (this.live) return this.live.blockHeight;
    return this.baseBlock + Math.floor((Date.now() - this.startedAt) / (SLOT_MS * BLOCK_SLOTS));
  }

  get epoch(): number {
    if (this.live) return this.live.epoch;
    return Math.floor(this.slot / EPOCH_SLOTS);
  }

  get txCount(): number {
    return this._txCount;
  }

  snapshot(): ChainState {
    const liveNetwork = this.live?.network ?? this.network;
    return {
      network: liveNetwork,
      mode: this.live ? liveNetwork : "simulated",
      note: this.live
        ? `Live ${liveNetwork} tip via Koios. On-chain writes go through the operator-wallet builders (publish/fund/settle) when configured; unconfigured deployments stay read-only.`
        : `Local ${this.network}-shaped simulation — live Koios reads are not active (no key/mode set, or the last read failed).`,
      slot: this.slot,
      blockHeight: this.blockHeight,
      epoch: this.epoch,
      startedAt: this.startedAt,
      txCount: this._txCount,
    };
  }

  /** Deterministic-looking 64-hex transaction id. */
  txHash(material: string): string {
    this._txCount += 1;
    return createHash("sha256")
      .update(`${material}:${Date.now()}:${this._txCount}`)
      .digest("hex");
  }

  txRef(
    purpose: ChainTxRef["purpose"],
    material: string,
    feeLovelace = 174_833
  ): ChainTxRef {
    // Engine-local receipt: this hash was never submitted to a chain, so it
    // carries no block/slot and is status "local" (never "confirmed").
    // Real chain adapters record their own refs with source:"chain".
    const txHash = this.txHash(material);
    return {
      purpose,
      txHash,
      feeLovelace,
      blockHeight: 0,
      slot: 0,
      at: Date.now(),
      status: "local",
      source: "engine",
    };
  }
}
