"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { RhestraSymbol, RhestraWordmark } from "@/components/glyphs/RhestraLogo";
import { PROTOCOL_VERSION } from "@/lib/protocol/types";

/**
 * Marketing chrome for the public site: precision navigation and a
 * protocol-grade footer. Console, auth and marketing each carry their own
 * chrome; the visual language (obsidian, hairlines, aurora accents) is one
 * system across all of them.
 */

const NAV_LINKS = [
  { href: "/#primitives", label: "Primitives" },
  { href: "/#lifecycle", label: "Lifecycle" },
  { href: "/#instruments", label: "Instruments" },
  { href: "/#security", label: "Security" },
  { href: "/faq", label: "FAQ" },
  { href: "/developers", label: "Developers" },
];

export function SiteNav() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={`fixed inset-x-0 top-0 z-40 transition-colors duration-standard ${
        scrolled ? "border-b border-hairline bg-obsidian/85 backdrop-blur-xl" : "border-b border-transparent"
      }`}
    >
      <div className="mx-auto flex h-[60px] max-w-[1200px] items-center gap-6 px-4 md:px-6">
        <Link href="/" className="flex items-center gap-2.5" aria-label="RHESTRA home">
          <RhestraSymbol size={28} />
          <span className="hidden flex-col leading-none sm:flex">
            <RhestraWordmark size={13} />
            <span className="mt-1 text-2xs text-mist">Commitment-native finance</span>
          </span>
        </Link>

        <nav className="hidden flex-1 items-center justify-center gap-1 lg:flex" aria-label="Site">
          {NAV_LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="rounded-md px-3 py-1.5 text-[13px] text-mist transition-colors duration-micro hover:bg-alloy/40 hover:text-porcelain"
            >
              {l.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2 lg:ml-0">
          <Link
            href="/signin"
            className="hidden rounded-[8px] px-3 py-2 text-[13px] font-medium text-violet-singularity transition-colors duration-micro hover:text-porcelain sm:block"
          >
            Sign in
          </Link>
          <Link
            href="/console"
            className="inline-flex min-h-[44px] items-center justify-center rounded-[8px] bg-gradient-to-r from-violet-singularity to-[#7FD8F2] px-4 py-2 text-[13px] font-medium text-[#0A0D14] transition-all duration-micro hover:shadow-glowviolet active:brightness-95 lg:min-h-0"
          >
            Open console
          </Link>
          <button
            onClick={() => setOpen(true)}
            className="grid min-h-[44px] min-w-[44px] place-items-center rounded-md border border-hairline bg-alloy/40 text-mist transition-colors hover:text-porcelain lg:hidden"
            aria-label="Open menu"
            aria-expanded={open}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
        </div>
      </div>

      <AnimatePresence>
        {open ? (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              onClick={() => setOpen(false)}
              className="fixed inset-0 z-40 bg-[#04060B]/70 backdrop-blur-[2px] lg:hidden"
            />
            <motion.aside
              initial={{ x: 40, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 40, opacity: 0 }}
              transition={{ type: "spring", stiffness: 340, damping: 32 }}
              className="fixed bottom-0 right-0 top-0 z-50 w-[280px] overflow-y-auto border-l border-hairline bg-basalt/95 px-4 pb-8 pt-4 backdrop-blur-xl lg:hidden"
            >
              <div className="flex items-center justify-between">
                <RhestraSymbol size={26} />
                <button
                  onClick={() => setOpen(false)}
                  className="grid min-h-[44px] min-w-[44px] place-items-center rounded-md text-mist hover:bg-alloy/50 hover:text-porcelain"
                  aria-label="Close menu"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>
              <nav className="mt-6 flex flex-col gap-1" aria-label="Site mobile">
                {NAV_LINKS.map((l) => (
                  <Link
                    key={l.href}
                    href={l.href}
                    onClick={() => setOpen(false)}
                    className="flex min-h-[44px] items-center rounded-lg px-3 py-2.5 text-[14px] text-mist transition-colors hover:bg-alloy/40 hover:text-porcelain"
                  >
                    {l.label}
                  </Link>
                ))}
              </nav>
              <div className="mt-6 border-t border-hairline pt-4">
                <Link
                  href="/signin"
                  onClick={() => setOpen(false)}
                  className="block rounded-lg px-3 py-2.5 text-[14px] font-medium text-violet-singularity transition-colors hover:bg-alloy/40"
                >
                  Sign in
                </Link>
                <Link
                  href="/console"
                  onClick={() => setOpen(false)}
                  className="mt-2 block rounded-[8px] bg-gradient-to-r from-violet-singularity to-[#7FD8F2] px-3 py-2.5 text-center text-[13px] font-medium text-[#0A0D14]"
                >
                  Open console
                </Link>
                <div className="num mt-4 px-3 text-2xs text-mist">v{PROTOCOL_VERSION}</div>
              </div>
            </motion.aside>
          </>
        ) : null}
      </AnimatePresence>
    </header>
  );
}

const FOOTER_COLUMNS: { title: string; links: { href: string; label: string }[] }[] = [
  {
    title: "Protocol",
    links: [
      { href: "/console", label: "Console overview" },
      { href: "/exchange", label: "Exchange" },
      { href: "/liquidity", label: "Liquidity engine" },
      { href: "/graph", label: "Commitment graph" },
    ],
  },
  {
    title: "Operate",
    links: [
      { href: "/studio", label: "Commitment studio" },
      { href: "/settlement", label: "Settlement network" },
      { href: "/treasury", label: "Treasury console" },
      { href: "/evidence", label: "Evidence registry" },
    ],
  },
  {
    title: "Company",
    links: [
      { href: "/legal/terms", label: "Terms" },
      { href: "/legal/privacy", label: "Privacy" },
      { href: "/legal/cookies", label: "Cookies" },
      { href: "/legal/disclosures", label: "Disclosures" },
      { href: "/faq", label: "FAQ" },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="border-t border-hairline">
      <div className="mx-auto grid max-w-[1200px] gap-10 px-4 py-12 md:grid-cols-[1.2fr_1fr_1fr_1fr] md:px-6">
        <div>
          <div className="flex items-center gap-2.5">
            <RhestraSymbol size={26} />
            <RhestraWordmark size={12} />
          </div>
          <p className="mt-3 max-w-xs text-[13px] leading-relaxed text-mist">
            Explicit terms. Deterministic settlement waterfalls. Validator-enforced transitions -
            never an interface. Own your commitments. Verify everything.
          </p>
          <div className="num mt-4 text-2xs text-mist">
            v{PROTOCOL_VERSION} · preprod · simulated
          </div>
        </div>
        {FOOTER_COLUMNS.map((col) => (
          <div key={col.title}>
            <div className="label-micro">{col.title}</div>
            <ul className="mt-3 space-y-2">
              {col.links.map((l) => (
                <li key={l.href}>
                  <Link
                    href={l.href}
                    className="text-[13px] text-mist transition-colors duration-micro hover:text-porcelain"
                  >
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-hairline">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-2 px-4 py-4 text-2xs text-mist md:px-6">
          <span>© {new Date().getFullYear()} RHESTRA Protocol. On-chain state simulated preprod; validators specified in the blueprint, not audited.</span>
          <span className="num">Built from Nairobi (-1.2864, 36.8172) · Africa-to-global</span>
        </div>
      </div>
    </footer>
  );
}
