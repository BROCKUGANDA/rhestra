import type { ReactNode } from "react";
import Link from "next/link";
import { RhestraSymbol } from "@/components/glyphs/RhestraLogo";

const DOCS = [
  { href: "/legal/terms", label: "Terms of Service" },
  { href: "/legal/privacy", label: "Privacy Notice" },
  { href: "/legal/cookies", label: "Cookie Notice" },
  { href: "/legal/disclosures", label: "Risk & Data Disclosures" },
];

export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto grid max-w-[1080px] gap-8 px-4 pb-20 pt-[88px] md:px-6 lg:grid-cols-[220px_1fr]">
      <aside className="h-fit lg:sticky lg:top-24">
        <div className="flex items-center gap-2.5 pb-4">
          <RhestraSymbol size={22} />
          <span className="label-micro">Legal</span>
        </div>
        <nav className="space-y-1">
          {DOCS.map((d) => (
            <Link
              key={d.href}
              href={d.href}
              className="block rounded-lg px-3 py-2 text-[13px] text-mist transition-colors duration-micro hover:bg-alloy/40 hover:text-porcelain"
            >
              {d.label}
            </Link>
          ))}
        </nav>
        <p className="mt-4 px-3 text-2xs leading-relaxed text-mist">
          Effective date: 10 December 2025. Questions: legal@rhestra.example
        </p>
      </aside>
      <main className="min-w-0">{children}</main>
    </div>
  );
}
