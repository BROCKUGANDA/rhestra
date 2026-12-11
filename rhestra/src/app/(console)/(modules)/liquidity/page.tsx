import type { Metadata } from "next";
import { LiquidityView } from "./LiquidityView";

export const metadata: Metadata = {
  title: "Liquidity Engine - pools, reservations and policies",
  description: "Providers deposit into policy-bounded pools; only unreserved capital can leave. Utilization, concentration and lock periods are explicit.",
  alternates: { canonical: "/liquidity" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <LiquidityView />;
}
