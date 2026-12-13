import type { Metadata } from "next";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { config } from "@/server/config";
import type { Role } from "@/lib/protocol/rbac";

export const metadata: Metadata = {
  title: "Create account",
  description: "Create a RHESTRA console account and claim a workspace desk in the preprod deployment.",
  robots: { index: false, follow: true },
};

export default function SignUpPage() {
  return <AuthScreen mode="signup" allowedRoles={config.signupRoles as Role[]} />;
}
