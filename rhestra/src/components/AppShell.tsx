"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { useAppState } from "@/lib/client/store";
import { RhestraSymbol } from "@/components/glyphs/RhestraLogo";
import { ProtocolGlyph, type GlyphName } from "@/components/glyphs/ProtocolGlyph";
import { Badge, Button, Select, KV, Input } from "@/components/primitives/ui";
import { Modal } from "@/components/primitives/overlays";
import { PROTOCOL_VERSION } from "@/lib/protocol/types";
import type { Role } from "@/lib/protocol/rbac";
import { formatAsset } from "@/lib/protocol/format";
import { identityInitial, identityMenuItems, nextMenuIndex } from "@/lib/client/identity-menu";

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */

interface NavItem {
  href: string;
  label: string;
  glyph: GlyphName;
  /** Roles that see this item; omitted = every role (all pages stay readable). */
  roles?: Role[];
}

/** Role-filtered navigation: write-centric modules only appear for roles
 *  that can act there; read-only surfaces stay visible to everyone.
 *  Unknown session (first paint) shows everything - filtering applies once
 *  the role is known, so nothing flashes out of the nav. */
function navGroupsFor(role?: Role): { group: string; items: NavItem[] }[] {
  if (!role) return NAV_GROUPS;
  return NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => !i.roles || i.roles.includes(role)),
  })).filter((g) => g.items.length > 0);
}

const NAV_GROUPS: { group: string; items: NavItem[] }[] = [
  {
    group: "Console",
    items: [{ href: "/console", label: "Overview", glyph: "commitment" }],
  },
  {
    group: "Markets",
    items: [
      { href: "/exchange", label: "Exchange", glyph: "exchange" },
      { href: "/liquidity", label: "Liquidity Engine", glyph: "liquidity" },
      { href: "/graph", label: "Commitment Graph", glyph: "graph" },
    ],
  },
  {
    group: "Operations",
    items: [
      { href: "/studio", label: "Commitment Studio", glyph: "commitment", roles: ["member", "governance"] },
      { href: "/settlement", label: "Settlement Network", glyph: "settlement" },
      { href: "/treasury", label: "Treasury Console", glyph: "treasury" },
      { href: "/evidence", label: "Evidence Registry", glyph: "evidence" },
      { href: "/billing", label: "Billing & Plans", glyph: "capital", roles: ["member", "governance"] },
    ],
  },
  {
    group: "Capital",
    items: [
      { href: "/capital", label: "Capital Desk", glyph: "capital" },
      { href: "/risk", label: "Risk Observatory", glyph: "risk" },
    ],
  },
  {
    group: "Intelligence",
    items: [{ href: "/intelligence", label: "Rhestra Intelligence", glyph: "intelligence" }],
  },
  {
    group: "Protocol",
    items: [
      { href: "/governance", label: "Governance Centre", glyph: "governance" },
      { href: "/developers", label: "Developer Gateway", glyph: "developer" },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Wallet modal                                                        */
/* ------------------------------------------------------------------ */

const SIMULATE_OPTIONS: { value: string; label: string }[] = [
  { value: "normal", label: "Normal operation" },
  { value: "no_wallets", label: "No wallets installed" },
  { value: "rejected", label: "Connection rejected" },
  { value: "wrong_network", label: "Wallet on wrong network" },
  { value: "timeout", label: "Provider timeout" },
  { value: "insufficient_ada", label: "Insufficient ADA for fees" },
];

function WalletModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const {
    wallets,
    discoverWallets,
    connectWallet,
    walletState,
    walletMismatch,
    disconnectWallet,
    wallet,
    simulate,
    setSimulate,
  } = useAppState();

  useEffect(() => {
    if (open) void discoverWallets(simulate);
  }, [open, simulate, discoverWallets]);

  const [detectedExts, setDetectedExts] = useState<string[]>([]);
  useEffect(() => {
    const cardano =
      (window as unknown as { cardano?: Record<string, unknown> }).cardano ?? {};
    setDetectedExts(Object.keys(cardano));
  }, []);

  const failed = ["rejected", "unavailable", "wrong_network", "timeout"].includes(walletState);

  return (
    <Modal open={open} onClose={onClose} title="Connect wallet" width="max-w-md">
      {wallet && walletState === "connected" ? (
        <div>
          <div className="mb-4 flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-full border border-hairline bg-alloy/50 font-display text-sm text-violet-singularity">
              {wallet.walletName.slice(0, 1)}
            </div>
            <div>
              <div className="font-medium text-porcelain">{wallet.walletName}</div>
              <div className="label-micro">Network id {wallet.networkId} - {wallet.networkId === 1 ? "mainnet" : "preprod"}</div>
            </div>
          </div>
          <KV k="Address" v={wallet.address} />
          <KV k="Stake address" v={wallet.stakeAddress} />
          <KV k="ADA" v={formatAsset(wallet.balanceLovelace, "ada")} />
          <KV k="tUSDM" v={formatAsset(wallet.balanceTusdm, "tusdm")} />
          <p className="mt-3 rounded-card border border-hairline bg-alloy/25 px-3 py-2.5 text-xs leading-relaxed text-mist">
            {wallet.real
              ? "Connected through your CIP-30 extension: address and balance come from the wallet itself, and every transaction must be signed by it."
              : "Simulated wallet in demo mode: balances are illustrative and every submission is labeled simulated. Install a CIP-30 extension to connect a real wallet."}
          </p>
          <div className="mt-4">
            <Button variant="secondary" size="sm" onClick={() => { disconnectWallet(); onClose(); }}>
              Disconnect
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <div className="mb-4">
            <span className="label-micro">Demo failure simulation</span>
            <Select
              className="mt-1.5"
              value={simulate}
              onChange={(e) => setSimulate(e.target.value as typeof simulate)}
            >
              {SIMULATE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
            <p className="mt-1.5 text-xs leading-snug text-mist">
              Exercises the design system's completeness states: unavailable, rejected, wrong network,
              timeout, insufficient ADA.
            </p>
          </div>

          {simulate === "no_wallets" ? (
            <div className="rounded-card border border-dashed border-hairline px-4 py-6 text-center">
              <div className="font-medium text-porcelain">No CIP-30 wallets discovered</div>
              <p className="mt-1 text-xs leading-relaxed text-mist">
                RHESTRA discovered no wallet extensions exposing window.cardano. Install a CIP-30
                wallet, or switch the simulation back to normal operation.
              </p>
            </div>
          ) : failed ? (
            <div
              className={`rounded-card border px-4 py-4 ${
                walletState === "wrong_network"
                  ? "border-solar/40 bg-solar/5"
                  : "border-ember/40 bg-ember/5"
              }`}
            >
              <div className="font-medium text-porcelain">
                {walletState === "rejected" && "Connection request rejected"}
                {walletState === "wrong_network" && "Network mismatch — nothing was submitted"}
                {walletState === "timeout" && "Wallet provider timeout"}
                {walletState === "unavailable" && "Wallet unavailable"}
              </div>
              {walletState === "wrong_network" ? (
                <div className="mt-2 flex flex-wrap gap-1.5 text-2xs">
                  <span className="rounded-full border border-solar/40 bg-solar/10 px-2 py-0.5 text-solar">Wallet: {walletMismatch?.actual === 1 ? "mainnet" : "testnet"} · network id {walletMismatch?.actual ?? 1}</span>
                  <span className="rounded-full border border-hairline px-2 py-0.5 text-mist">RHESTRA expects: {walletMismatch?.expected === 1 ? "mainnet" : "preprod"} · network id {walletMismatch?.expected ?? 0}</span>
                </div>
              ) : null}
              <p className="mt-1 text-xs leading-relaxed text-mist">
                {walletState === "rejected" &&
                  "The CIP-30 enable() request was declined in the wallet. Nothing was signed or submitted; no state changed."}
                {walletState === "wrong_network" &&
                  (walletMismatch?.guidance ??
                    "Switch the wallet to Cardano Preprod and retry — connection stops here before anything is signed.")}
                {walletState === "timeout" &&
                  "The provider did not answer within the timeout window. Retry, or check the wallet extension."}
                {walletState === "unavailable" &&
                  "The selected wallet could not be reached. Re-run discovery."}
              </p>
              <div className="mt-3">
                <Button size="sm" variant="secondary" onClick={() => void discoverWallets(simulate)}>
                  Re-run discovery
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {wallets.map((w) => (
                <button
                  key={w.id}
                  onClick={() => void connectWallet(w.id, simulate)}
                  disabled={walletState === "connecting"}
                  className="flex w-full items-center gap-3 rounded-card border border-hairline bg-alloy/30 px-4 py-3 text-left transition-all duration-micro hover:border-violet-singularity/40 hover:bg-alloy/60 disabled:opacity-50"
                >
                  <span className="grid h-8 w-8 place-items-center rounded-full border border-hairline bg-basalt font-display text-xs text-violet-singularity">
                    {w.iconGlyph}
                  </span>
                  <span className="flex-1">
                    <span className="block text-[13px] font-medium text-porcelain">
                      {w.name}{" "}<span className="text-mist">{detectedExts.includes(w.apiName) ? "extension detected" : "(simulated)"}</span>
                    </span>
                    <span className="num block text-2xs text-mist">
                      {formatAsset(w.balanceLovelace, "ada", { compact: true })} · CIP-30
                    </span>
                  </span>
                  {walletState === "connecting" ? (
                    <svg className="h-4 w-4 animate-spin text-mist" viewBox="0 0 24 24" fill="none">
                      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
                      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
                    </svg>
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="text-mist">
                      <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </button>
              ))}
              {walletState === "connecting" ? (
                <p className="rounded-card border border-ion/30 bg-ion/5 px-3 py-2.5 text-xs leading-relaxed text-mist" role="status">
                  <span className="font-medium text-porcelain">Waiting for wallet approval.</span>{" "}
                  The CIP-30 enable() request is pending — approve it in your wallet extension.
                  Nothing is signed or submitted until you confirm, and a submitted transaction
                  would then move pending → confirmed (or fail at evaluation), never silently.
                </p>
              ) : null}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Settings popover                                                    */
/* ------------------------------------------------------------------ */

function SettingsPopover() {
  const { soundOn, setSoundOn, hapticsOn, setHapticsOn, playTone } = useAppState();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="grid min-h-[44px] min-w-[44px] place-items-center rounded-md border border-hairline bg-alloy/40 text-mist transition-colors duration-micro hover:text-porcelain lg:min-h-0 lg:min-w-0"
        title="Interface preferences"
        aria-label="Interface preferences"
        aria-haspopup="true"
        aria-expanded={open}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
          <path d="M4 7h16M4 12h10M4 17h7" />
          <circle cx="18" cy="17" r="2" />
        </svg>
      </button>
      <AnimatePresence>
        {open ? (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
            <motion.div
              initial={{ opacity: 0, y: 6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6 }}
              transition={{ duration: 0.15 }}
              className="panel-elevated absolute right-0 top-12 z-50 w-72 max-w-[calc(100vw-24px)] bg-basalt/95 px-4 py-3"
            >
              <div className="label-micro">Sensory feedback</div>
              <button
                onClick={() => {
                  setSoundOn(!soundOn);
                  if (!soundOn) playTone("confirm");
                }}
                aria-pressed={soundOn}
                className="mt-2 flex min-h-[44px] w-full items-center justify-between rounded-lg px-2 py-2 text-left text-[13px] text-porcelain hover:bg-alloy/50 lg:min-h-0"
              >
                <span>Sound cues</span>
                <span
                  className={`relative h-5 w-9 rounded-full transition-colors duration-micro ${soundOn ? "bg-violet-singularity/70" : "bg-alloy"}`}
                >
                  <span
                    className={`absolute top-0.5 h-4 w-4 rounded-full bg-porcelain transition-all duration-micro ${soundOn ? "left-[18px]" : "left-0.5"}`}
                  />
                </span>
              </button>
              <p className="px-2 pb-2 text-2xs leading-snug text-mist">
                Muted by default. Confirmation, allocation, settlement and warning tones.
              </p>
              <button
                onClick={() => setHapticsOn(!hapticsOn)}
                aria-pressed={hapticsOn}
                className="flex min-h-[44px] w-full items-center justify-between rounded-lg px-2 py-2 text-left text-[13px] text-porcelain hover:bg-alloy/50 lg:min-h-0"
              >
                <span>Haptics</span>
                <span
                  className={`relative h-5 w-9 rounded-full transition-colors duration-micro ${hapticsOn ? "bg-violet-singularity/70" : "bg-alloy"}`}
                >
                  <span
                    className={`absolute top-0.5 h-4 w-4 rounded-full bg-porcelain transition-all duration-micro ${hapticsOn ? "left-[18px]" : "left-0.5"}`}
                  />
                </span>
              </button>
              <p className="px-2 pb-1 text-2xs leading-snug text-mist">
                Optional vibration on supported mobile browsers. Never required for status information.
              </p>
              <div className="mt-2 border-t border-hairline px-2 pt-2 text-2xs text-mist">
                Motion respects your system reduced-motion preference.
              </div>
            </motion.div>
          </>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Chain ticker                                                        */
/* ------------------------------------------------------------------ */

function ChainTicker() {
  const { chain, live, stale } = useAppState();
  return (
    <div className="hidden items-center gap-3 xl:flex">
      {stale ? (
        <Badge tone="solar" dot>
          Index stale
        </Badge>
      ) : (
        <Badge tone={live ? "ion" : "solar"} dot>
          {live ? "Live" : "Reconnecting"}
        </Badge>
      )}
      <div className="num flex items-center gap-3 text-2xs text-mist">
        <span>
          <span className="text-mist/70">slot</span> {chain ? chain.slot.toLocaleString("en-US") : "…"}
        </span>
        <span>
          <span className="text-mist/70">block</span> {chain ? chain.blockHeight.toLocaleString("en-US") : "…"}
        </span>
        <span>
          <span className="text-mist/70">epoch</span> {chain ? chain.epoch : "…"}
        </span>
        {chain?.mode === "simulated" && (
          <span className="rounded-sm border border-amber-300/40 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-amber-200">
            Simulated chain
          </span>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Identity (RBAC session) modal                                       */
/* ------------------------------------------------------------------ */

const IDENTITY_ROLES: { role: "member" | "oracle" | "arbitrator" | "governance"; glyph: GlyphName }[] = [
  { role: "member", glyph: "commitment" },
  { role: "oracle", glyph: "settlement" },
  { role: "arbitrator", glyph: "governance" },
  { role: "governance", glyph: "developer" },
];

const ORG_OPTIONS = [
  { id: "org_kilifi", name: "Kilifi Solar Collective" },
  { id: "org_solara", name: "Solara Grid Works" },
  { id: "org_amani", name: "Amani Foods Ltd" },
  { id: "org_horizon", name: "Horizon Ledger Studio" },
];

type SwitchableRole = "member" | "oracle" | "arbitrator" | "governance";

function IdentityModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { session, setIdentity, signOutSession } = useAppState();
  const [role, setRole] = useState<SwitchableRole>(
    (session?.role as SwitchableRole | undefined) ?? "member"
  );
  const [orgId, setOrgId] = useState(session?.orgId ?? "org_kilifi");
  const [email, setEmail] = useState(session?.email ?? "");
  const [busy, setBusy] = useState(false);

  return (
    <Modal open={open} onClose={onClose} title="Identity & role" width="max-w-lg">
      <div className="mb-4">
        <div className="label-micro">Current session</div>
        <div className="mt-2 flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-full border border-hairline bg-alloy/50 text-xs font-medium text-violet-singularity">
            {(session?.label ?? "V").slice(0, 1).toUpperCase()}
          </span>
          <div>
            <div className="text-[13px] font-medium text-porcelain">{session?.label ?? "Visitor"}</div>
            <div className="label-micro">{session?.role ?? "visitor"} · signed session cookie · 8h</div>
          </div>
        </div>
      </div>

      <div className="label-micro">Switch role (RBAC demo)</div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {IDENTITY_ROLES.map((r) => {
          const active = role === r.role;
          return (
            <button
              key={r.role}
              onClick={() => setRole(r.role)}
              className={`flex items-start gap-2.5 rounded-card border px-3.5 py-3 text-left transition-colors duration-micro ${
                active
                  ? "border-violet-singularity/50 bg-violet-singularity/10"
                  : "border-hairline bg-alloy/20 hover:bg-alloy/45"
              }`}
            >
              <span className={active ? "mt-0.5 text-violet-singularity" : "mt-0.5 text-mist"}>
                <ProtocolGlyph name={r.glyph} size={16} />
              </span>
              <span>
                <span className="block text-[13px] font-medium text-porcelain">{r.role}</span>
                <span className="block text-2xs leading-snug text-mist">
                  {r.role === "member" && "Create, publish, fund, bill"}
                  {r.role === "oracle" && "Attest, prepare, execute settlements"}
                  {r.role === "arbitrator" && "Dispute, resolve, recover, refund"}
                  {r.role === "governance" && "Protocol parameter changes"}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {role === "member" ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <span className="label-micro">Organization workspace</span>
            <Select className="mt-1.5" value={orgId} onChange={(e) => setOrgId(e.target.value)}>
              {ORG_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <span className="label-micro">Billing email (optional)</span>
            <Input
              type="email"
              className="mt-1.5"
              placeholder="treasury@yourorg.example"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
        </div>
      ) : null}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            void signOutSession();
            onClose();
          }}
        >
          Sign out to visitor
        </Button>
        <Button
          variant="primary"
          size="sm"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            const ok = await setIdentity({ role, orgId: role === "member" ? orgId : undefined, email: email || undefined });
            setBusy(false);
            if (ok) onClose();
          }}
        >
          Apply identity
        </Button>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Mobile drawer navigation                                            */
/* ------------------------------------------------------------------ */

function MobileNavDrawer({
  open,
  onClose,
  activeHref,
}: {
  open: boolean;
  onClose: () => void;
  activeHref: string;
}) {
  const { session, signOutSession } = useAppState();
  const router = useRouter();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={onClose}
            className="fixed inset-0 z-40 bg-[#04060B]/70 backdrop-blur-[2px] lg:hidden"
          />
          <motion.aside
            initial={{ x: -40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -40, opacity: 0 }}
            transition={{ type: "spring", stiffness: 340, damping: 32 }}
            className="fixed bottom-0 left-0 top-0 z-50 w-[280px] overflow-y-auto border-r border-hairline bg-basalt/95 px-3 pb-[max(16px,env(safe-area-inset-bottom))] backdrop-blur-xl lg:hidden"
          >
            <div className="flex items-center justify-between px-2 py-4">
              <a href="/console" onClick={onClose}>
                <RhestraSymbol size={26} />
              </a>
              <button
                onClick={onClose}
                className="grid min-h-[44px] min-w-[44px] place-items-center rounded-md text-mist hover:bg-alloy/50 hover:text-porcelain"
                aria-label="Close navigation"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            {navGroupsFor(session?.role).map((g) => (
              <div key={g.group} className="pb-4">
                <div className="label-micro px-2 pb-1.5">{g.group}</div>
                {g.items.map((item) => {
                  const active = activeHref === item.href;
                  return (
                    <a
                      key={item.href}
                      href={item.href}
                      onClick={onClose}
                      className={`flex min-h-[44px] items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-[14px] transition-colors ${
                        active
                          ? "bg-violet-singularity/12 text-porcelain"
                          : "text-mist hover:bg-alloy/40 hover:text-porcelain"
                      }`}
                    >
                      <span className={active ? "text-violet-singularity" : "text-mist"}>
                        <ProtocolGlyph name={item.glyph} size={17} />
                      </span>
                      {item.label}
                    </a>
                  );
                })}
              </div>
            ))}
            <div className="border-t border-hairline px-2 pb-6 pt-3">
              <div className="num text-2xs text-mist">v{PROTOCOL_VERSION}</div>
              <div className="mt-1 break-words text-2xs text-mist">
                {session ? `Signed in as ${session.label} (${session.role})` : "Visitor session - read only"}
              </div>
              {session ? (
                <button
                  type="button"
                  onClick={() => {
                    void signOutSession().then(() => {
                      onClose();
                      router.push("/");
                    });
                  }}
                  className="mt-2 flex min-h-[44px] w-full items-center rounded-lg px-2.5 text-[13px] text-ember transition-colors hover:bg-ember/10"
                >
                  Sign out
                </button>
              ) : (
                <a
                  href="/signin"
                  onClick={onClose}
                  className="mt-2 flex min-h-[44px] w-full items-center rounded-lg px-2.5 text-[13px] font-medium text-violet-singularity transition-colors hover:bg-alloy/40"
                >
                  Sign in
                </a>
              )}
            </div>
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>
  );
}

/* ------------------------------------------------------------------ */
/* Identity menu (account / session)                                   */
/* ------------------------------------------------------------------ */

function IdentityMenu({ onOpenIdentity }: { onOpenIdentity: () => void }) {
  const { session, signOutSession } = useAppState();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const items = identityMenuItems(session);
  const orgName = session?.orgId
    ? (ORG_OPTIONS.find((o) => o.id === session.orgId)?.name ?? session.orgId)
    : null;

  const closeMenu = useCallback((focusTrigger: boolean) => {
    setOpen(false);
    if (focusTrigger) buttonRef.current?.focus();
  }, []);

  /* Move focus into the menu when it opens. */
  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>("[data-menu-item]")?.focus();
  }, [open]);

  /* Keyboard: Escape closes, arrows/Home/End move, Tab cycles (trap-ish). */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const els = Array.from(
        menuRef.current?.querySelectorAll<HTMLElement>("[data-menu-item]") ?? []
      );
      if (els.length === 0) return;
      const current = els.indexOf(document.activeElement as HTMLElement);
      if (e.key === "Escape") {
        e.preventDefault();
        closeMenu(true);
      } else if (
        e.key === "ArrowDown" ||
        e.key === "ArrowUp" ||
        e.key === "Home" ||
        e.key === "End"
      ) {
        e.preventDefault();
        els[nextMenuIndex(current, e.key, els.length)]?.focus();
      } else if (e.key === "Tab" && current >= 0) {
        e.preventDefault();
        const next = e.shiftKey
          ? current <= 0
            ? els.length - 1
            : current - 1
          : current === els.length - 1
            ? 0
            : current + 1;
        els[next]?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, closeMenu]);

  const handleSignOut = async () => {
    setSigningOut(true);
    await signOutSession(); // DELETE /api/session + local reset + toast
    setSigningOut(false);
    setOpen(false);
    router.push("/");
  };

  const itemClass =
    "flex min-h-[44px] w-full items-center justify-between gap-3 rounded-[8px] px-3 py-2.5 text-left text-[13px] transition-colors duration-micro hover:bg-alloy/60 disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <div className="relative" ref={menuRef}>
      <button
        ref={buttonRef}
        id="identity-menu-button"
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="identity-menu"
        title="Account and session"
        className="flex min-h-[44px] items-center gap-2 rounded-[8px] border border-hairline bg-alloy/40 px-2.5 py-2 text-xs text-mist transition-colors hover:border-violet-singularity/40 hover:text-porcelain lg:min-h-0"
      >
        <span
          aria-hidden="true"
          className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-hairline bg-basalt text-2xs font-semibold text-violet-singularity"
        >
          {identityInitial(session)}
        </span>
        <span className="hidden max-w-[130px] truncate md:inline">
          {session?.label ?? "Visitor"}
        </span>
        <span className="shrink-0 uppercase tracking-[0.08em]">
          {session?.role ?? "visitor"}
        </span>
        <svg
          aria-hidden="true"
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          className={`shrink-0 transition-transform duration-micro ${open ? "rotate-180" : ""}`}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <AnimatePresence>
        {open ? (
          <>
            <div className="fixed inset-0 z-40" onClick={() => closeMenu(false)} aria-hidden="true" />
            <motion.div
              id="identity-menu"
              role="menu"
              aria-labelledby="identity-menu-button"
              initial={{ opacity: 0, y: 6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6 }}
              transition={{ duration: 0.15 }}
              className="panel-elevated absolute right-0 top-[calc(100%+8px)] z-50 w-[300px] max-w-[calc(100vw-24px)] bg-basalt/95 p-2"
            >
              <div className="border-b border-hairline px-3 pb-3 pt-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-hairline bg-alloy/60 text-xs font-semibold text-violet-singularity"
                  >
                    {identityInitial(session)}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium text-porcelain" title={session?.label ?? "Visitor"}>
                      {session?.label ?? "Visitor"}
                    </div>
                    <div className="label-micro">
                      {session ? `${session.role} session · 8h` : "read-only visitor"}
                    </div>
                  </div>
                </div>
                {session ? (
                  <div className="mt-2 space-y-0.5 text-2xs text-mist">
                    {orgName ? <div className="truncate" title={orgName}>{orgName}</div> : null}
                    {session.email ? (
                      <div className="break-all">{session.email}</div>
                    ) : null}
                  </div>
                ) : (
                  <p className="mt-2 text-2xs leading-snug text-mist">
                    You are browsing as a visitor. Sign in to fund, attest, settle or administer.
                  </p>
                )}
              </div>
              <div className="py-1.5">
                {items.map((item) =>
                  item.href ? (
                    <a
                      key={item.id}
                      href={item.href}
                      role="menuitem"
                      data-menu-item
                      tabIndex={-1}
                      className={itemClass}
                      onClick={() => setOpen(false)}
                    >
                      <span>
                        <span className="block font-medium">{item.label}</span>
                        <span className="mt-0.5 block text-2xs leading-snug text-mist">{item.hint}</span>
                      </span>
                    </a>
                  ) : (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      data-menu-item
                      tabIndex={-1}
                      disabled={item.id === "signout" && signingOut}
                      className={`${itemClass} ${item.id === "signout" ? "text-ember hover:bg-ember/10" : "text-porcelain"}`}
                      onClick={() => {
                        if (item.id === "signout") {
                          void handleSignOut();
                        } else {
                          setOpen(false);
                          onOpenIdentity();
                        }
                      }}
                    >
                      <span>
                        <span className="block font-medium">
                          {item.id === "signout" && signingOut ? "Signing out…" : item.label}
                        </span>
                        <span className="mt-0.5 block text-2xs leading-snug text-mist">{item.hint}</span>
                      </span>
                    </button>
                  )
                )}
              </div>
            </motion.div>
          </>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Shell                                                               */
/* ------------------------------------------------------------------ */

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { wallet, walletState, session } = useAppState();
  const [walletOpen, setWalletOpen] = useState(false);
  const [identityOpen, setIdentityOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);

  const activeHref = useMemo(() => {
    if (pathname === "/console") return "/console";
    return (
      NAV_GROUPS.flatMap((g) => g.items)
        .map((i) => i.href)
        .find((href) => pathname.startsWith(href)) ?? ""
    );
  }, [pathname]);

  return (
    <div className="flex min-h-screen">
      {/* Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[236px] flex-col border-r border-hairline bg-basalt/60 backdrop-blur-xl lg:flex">
        <div className="px-5 pb-2 pt-5">
          <a href="/console" className="inline-block">
            <RhestraSymbol size={30} />
          </a>
        </div>
        <div className="px-5 pb-3 pt-1">
          <div className="font-display text-[13px] font-semibold tracking-[0.18em] text-porcelain">
            RHESTRA
          </div>
          <div className="text-2xs text-mist">Commitment-native finance</div>
        </div>
        <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-4">
          {navGroupsFor(session?.role).map((g) => (
            <div key={g.group}>
              <div className="label-micro px-2 pb-1.5">{g.group}</div>
              {g.items.map((item) => {
                const active = activeHref === item.href;
                return (
                  <a
                    key={item.href}
                    href={item.href}
                    className={`group relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition-all duration-micro ${
                      active
                        ? "bg-violet-singularity/12 text-porcelain"
                        : "text-mist hover:bg-alloy/40 hover:text-porcelain"
                    }`}
                  >
                    {active ? (
                      <motion.span
                        layoutId="nav-active"
                        className="absolute left-0 top-1/2 h-5 w-[2.5px] -translate-y-1/2 rounded-full bg-gradient-to-b from-violet-singularity to-ion"
                      />
                    ) : null}
                    <span className={active ? "text-violet-singularity" : "text-mist group-hover:text-porcelain"}>
                      <ProtocolGlyph name={item.glyph} size={17} />
                    </span>
                    {item.label}
                  </a>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="border-t border-hairline px-4 py-3">
          <div className="flex items-center justify-between text-2xs text-mist">
            <span className="num">v{PROTOCOL_VERSION}</span>
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-ion anim-blink" />
              preprod · simulated
            </span>
          </div>
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-h-screen w-full flex-col lg:pl-[236px]">
        {/* Topbar */}
        <header className="sticky top-0 z-30 border-b border-hairline bg-obsidian/80 backdrop-blur-xl">
          <div className="flex items-center gap-2 px-3 py-2 sm:gap-3 sm:px-4 sm:py-2.5 md:px-6">
            {/* Mobile nav trigger */}
            <button
              onClick={() => setNavOpen(true)}
              className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-md border border-hairline bg-alloy/40 text-mist transition-colors hover:text-porcelain lg:hidden lg:min-h-0 lg:min-w-0"
              aria-label="Open navigation"
              aria-haspopup="true"
              aria-expanded={navOpen}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            </button>
            <a href="/console" className="shrink-0 lg:hidden" aria-label="RHESTRA console home">
              <RhestraSymbol size={26} />
            </a>
            <div className="hidden sm:block">
              <ChainTicker />
            </div>
            <div className="flex-1" />
            <Badge tone="ion" className="hidden whitespace-nowrap md:inline-flex">Preprod · simulated</Badge>
            <SettingsPopover />
            {/* Identity / session menu: sign-in/sign-out live here */}
            <IdentityMenu onOpenIdentity={() => setIdentityOpen(true)} />
            <Button
              size="sm"
              variant={wallet && walletState === "connected" ? "success" : "primary"}
              onClick={() => setWalletOpen(true)}
              className="whitespace-nowrap"
            >
              {wallet && walletState === "connected" ? (
                <>
                  <span className="h-1.5 w-1.5 rounded-full bg-glacier" />
                  <span className="num">{formatAsset(wallet.balanceLovelace, "ada", { compact: true })}</span>
                  <span className="hidden md:inline text-mist">{wallet.walletName}</span>
                </>
              ) : (
                <>
                  <span className="sm:hidden">Wallet</span>
                  <span className="hidden sm:inline">Connect wallet</span>
                </>
              )}
            </Button>
          </div>
        </header>

        <main className="min-w-0 flex-1 px-3 py-5 sm:px-4 sm:py-6 md:px-8 md:py-8">
          {/* Enter-only page transition: unmounts must never race a render
              while WebGL canvases are alive on the outgoing page. */}
          <motion.div
            key={pathname}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 0.61, 0.36, 1] }}
            className="mx-auto max-w-[1240px]"
          >
            {children}
          </motion.div>
        </main>

        <footer className="border-t border-hairline px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-4 md:px-6">
          <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-2 text-2xs text-mist">
            <span>
              RHESTRA · on-chain state simulated preprod · validators specified in the blueprint, not audited ·{" "}
              <a href="/legal/terms" className="text-mist underline decoration-hairline underline-offset-2 hover:text-porcelain">Terms</a> ·{" "}
              <a href="/legal/privacy" className="text-mist underline decoration-hairline underline-offset-2 hover:text-porcelain">Privacy</a> ·{" "}
              <a href="/legal/disclosures" className="text-mist underline decoration-hairline underline-offset-2 hover:text-porcelain">Disclosures</a> ·{" "}
              <a href="/faq" className="text-mist underline decoration-hairline underline-offset-2 hover:text-porcelain">FAQ</a>
            </span>
            <span className="num">Own your commitments. Verify everything.</span>
          </div>
        </footer>
      </div>

      <WalletModal open={walletOpen} onClose={() => setWalletOpen(false)} />
      <IdentityModal open={identityOpen} onClose={() => setIdentityOpen(false)} />
      <MobileNavDrawer open={navOpen} onClose={() => setNavOpen(false)} activeHref={activeHref} />
    </div>
  );
}
