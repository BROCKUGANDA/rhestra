import type { Metadata } from "next";
import { EvidenceView } from "./EvidenceView";

export const metadata: Metadata = {
  title: "Evidence Registry - document hashes and attestations",
  description: "SHA-256 digests published on-chain, oracle attestations, disputed claims and a verification tool. Hashes prove publication, not truth.",
  alternates: { canonical: "/evidence" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <EvidenceView />;
}
