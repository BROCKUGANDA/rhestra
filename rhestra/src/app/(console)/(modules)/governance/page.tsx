import type { Metadata } from "next";
import { GovernanceView } from "./GovernanceView";

export const metadata: Metadata = {
  title: "Governance Centre - parameters, permissions, history",
  description: "Protocol configuration behind the configuration validator: change history, permissions matrix and the enforced state machine.",
  alternates: { canonical: "/governance" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <GovernanceView />;
}
