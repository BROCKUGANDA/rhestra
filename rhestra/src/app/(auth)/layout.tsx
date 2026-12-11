import type { ReactNode } from "react";

/**
 * Auth chrome: the immersive sign-in/sign-up experience renders its own
 * reactive 3D backdrop and card. No console shell, no marketing nav -
 * a focused surface with exactly one decision to make.
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-screen bg-obsidian">{children}</div>;
}
