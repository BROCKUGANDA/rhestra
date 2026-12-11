import type { Metadata } from "next";
import { RiskView } from "./RiskView";

export const metadata: Metadata = {
  title: "Risk Observatory - concentration, maturity and collateral",
  description: "Structural risk instrumentation: category concentration, maturity ladder, collateral headroom and waterfall-based loss scenarios.",
  alternates: { canonical: "/risk" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <RiskView />;
}
