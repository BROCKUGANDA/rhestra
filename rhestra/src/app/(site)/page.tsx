import type { Metadata } from "next";
import { getChain, getState } from "@/server/store";
import { LandingView, type LandingStats } from "./LandingView";

export const metadata: Metadata = {
  title: "Commitment-Native Finance on Cardano",
  description:
    "RHESTRA turns time-bound financial obligations into composable on-chain liquidity: commitments funded under explicit terms, settled through deterministic waterfalls, enforced by validators - never by an interface.",
  alternates: { canonical: "/" },
};

/**
 * The landing renders real protocol figures (server-computed from the live
 * store snapshot) so the narrative is grounded in the same state the
 * console reads - no mock marketing numbers.
 */
export default function LandingPage() {
  const s = getState();
  const poolLiquidity = s.pools.reduce((sum, p) => sum + p.deposited, 0);
  const reserved = s.pools.reduce((sum, p) => sum + p.reserved, 0);
  const openCapacity = s.commitments
    .filter((c) => ["published", "partially_funded"].includes(c.status))
    .reduce((sum, c) => sum + (c.targetAmount - c.fundedAmount), 0);
  const settled = s.commitments.filter((c) => c.status === "settled");
  const returned = settled.reduce((sum, c) => sum + c.returnedAmount, 0);
  const chain = getChain().snapshot();

  const stats: LandingStats = {
    poolLiquidity,
    reserved,
    openCapacity,
    returned,
    commitments: s.commitments.length,
    settledCount: settled.length,
    slot: chain?.slot ?? 0,
    blockHeight: chain?.blockHeight ?? 0,
    epoch: chain?.epoch ?? 0,
  };

  return <LandingView initialStats={stats} />;
}
