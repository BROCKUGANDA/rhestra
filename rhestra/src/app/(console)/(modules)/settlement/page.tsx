import type { Metadata } from "next";
import { SettlementView } from "./SettlementView";

export const metadata: Metadata = {
  title: "Settlement Network - deterministic repayment and recovery",
  description: "Prepare and execute settlement waterfalls; expiry, dispute, recovery and refund paths preserve claims and block unauthorized withdrawals.",
  alternates: { canonical: "/settlement" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <SettlementView />;
}
