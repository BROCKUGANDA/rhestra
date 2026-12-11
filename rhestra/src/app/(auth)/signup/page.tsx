import type { Metadata } from "next";
import { AuthScreen } from "@/components/auth/AuthScreen";

export const metadata: Metadata = {
  title: "Create account",
  description: "Create a RHESTRA console account and claim a workspace desk in the simulated preprod deployment.",
  robots: { index: false, follow: false },
};

export default function SignUpPage() {
  return <AuthScreen mode="signup" />;
}
