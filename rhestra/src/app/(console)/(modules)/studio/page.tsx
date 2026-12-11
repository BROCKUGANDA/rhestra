import type { Metadata } from "next";
import { StudioView } from "./StudioView";

export const metadata: Metadata = {
  title: "Commitment Studio - create enforceable obligations",
  description: "Define terms, lock collateral, publish evidence hashes, simulate the settlement waterfall and sign the publishing transaction.",
  alternates: { canonical: "/studio" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return <StudioView />;
}
