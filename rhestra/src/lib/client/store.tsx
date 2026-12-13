"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ChainState, ProtocolEvent, WalletDescriptor } from "@/lib/protocol/types";
import type { ProtocolSnapshot } from "@/lib/protocol/api";
import { can, type CapabilityAction, type Role } from "@/lib/protocol/rbac";
import { evaluateWalletNetwork, hexAddressToBech32, type AppNetwork } from "@/lib/client/wallet-network";

/* ------------------------------------------------------------------ */
/* Session (RBAC identity, separate from the wallet)                   */
/* ------------------------------------------------------------------ */

export interface ClientSession {
  sid: string;
  role: Role;
  orgId?: string;
  providerId: string;
  label: string;
  email?: string;
  exp: number;
}

export type { Role, CapabilityAction };
export { can };

/* ------------------------------------------------------------------ */
/* Wallet session                                                      */
/* ------------------------------------------------------------------ */

export interface WalletSession {
  /** True when backed by a real CIP-30 extension (vs simulated descriptor). */
  real?: boolean;
  walletId: string;
  walletName: string;
  address: string;
  stakeAddress: string;
  networkId: number;
  balanceLovelace: number;
  balanceTusdm: number;
}

export type SimulateMode =
  | "normal"
  | "no_wallets"
  | "rejected"
  | "wrong_network"
  | "timeout"
  | "insufficient_ada";

export type WalletUiState =
  | "disconnected"
  | "connecting"
  | "connected"
  | "rejected"
  | "unavailable"
  | "wrong_network"
  | "timeout";

/* ------------------------------------------------------------------ */
/* Toasts, sound, haptics                                              */
/* ------------------------------------------------------------------ */

export interface Toast {
  id: number;
  title: string;
  detail?: string;
  tone: "info" | "success" | "attention" | "error";
}

export type ToneName = "confirm" | "allocation" | "settlement" | "warning";

interface AppState {
  snapshot: ProtocolSnapshot | null;
  loading: boolean;
  loadError: string | null;
  stale: boolean;
  refresh: () => Promise<void>;
  chain: ChainState | null;
  live: boolean;
  toasts: Toast[];
  pushToast: (t: Omit<Toast, "id">) => void;
  dismissToast: (id: number) => void;
  wallet: WalletSession | null;
  walletState: WalletUiState;
  wallets: WalletDescriptor[];
  discoverWallets: (mode: SimulateMode) => Promise<WalletDescriptor[]>;
  connectWallet: (walletId: string, mode: SimulateMode) => Promise<boolean>;
  disconnectWallet: () => void;
  walletMismatch: { actual: number; expected: number; guidance: string } | null;
  simulate: SimulateMode;
  setSimulate: (m: SimulateMode) => void;
  soundOn: boolean;
  setSoundOn: (v: boolean) => void;
  hapticsOn: boolean;
  setHapticsOn: (v: boolean) => void;
  playTone: (t: ToneName) => void;
  buzz: (pattern?: number[]) => void;
  session: ClientSession | null;
  refreshSession: () => Promise<void>;
  setIdentity: (opts: { role: Role; orgId?: string; email?: string }) => Promise<boolean>;
  signOutSession: () => Promise<void>;
  can: (action: CapabilityAction) => boolean;
}

const Ctx = createContext<AppState | null>(null);

export function useAppState(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAppState outside provider");
  return v;
}


/* ------------------------------------------------------------------ */
/* Real CIP-30 wallet connect (extension present -> network-checked    */
/* real connection; absent -> null so the simulated path runs).        */
/* ------------------------------------------------------------------ */

const CIP30_API_NAMES: Record<string, string> = {
  nami: "nami",
  eternl: "eternl",
  lace: "lace",
  vespr: "vespr",
};

/** Display metadata for well-known CIP-30 extensions. */
const BROWSER_WALLET_META: Record<string, { name: string; glyph: string }> = {
  nami: { name: "Nami", glyph: "N" },
  eternl: { name: "Eternl", glyph: "E" },
  lace: { name: "Lace", glyph: "L" },
  vespr: { name: "Vespr", glyph: "V" },
  flint: { name: "Flint", glyph: "F" },
  gero: { name: "Gero", glyph: "G" },
  typhon: { name: "Typhon", glyph: "T" },
  yoroi: { name: "Yoroi", glyph: "Y" },
  nufi: { name: "NuFi", glyph: "N" },
  begin: { name: "Begin", glyph: "B" },
};

/**
 * Discover real CIP-30 wallets injected into the page. This is the real
 * wallet layer: the server can never see a browser extension, so discovery
 * belongs here, not in /api/wallet (which is demo-only).
 */
function discoverBrowserWallets(): WalletDescriptor[] {
  if (typeof window === "undefined") return [];
  const cardano = (window as unknown as { cardano?: Record<string, unknown> }).cardano;
  if (!cardano) return [];
  const out: WalletDescriptor[] = [];
  for (const [apiName, ext] of Object.entries(cardano)) {
    if (apiName === "icon" || !ext || typeof ext !== "object") continue;
    const e = ext as { enable?: unknown; name?: unknown };
    if (typeof e.enable !== "function") continue;
    const meta = BROWSER_WALLET_META[apiName];
    const name = meta?.name ?? (typeof e.name === "string" && e.name ? e.name : apiName);
    out.push({
      id: apiName,
      name,
      apiName,
      iconGlyph: (meta?.glyph ?? name.slice(0, 1)).toUpperCase(),
      available: true,
      supportedNetworks: ["preprod", "mainnet"],
      balanceLovelace: 0,
      balanceTusdm: 0,
      address: "",
      stakeAddress: "",
    });
  }
  return out;
}

type RealConnectResult =
  | { kind: "connected"; connection: WalletSession }
  | { kind: "wrong_network"; actual: number; expected: number; guidance: string }
  | { kind: "rejected" }
  | null;

async function tryRealCip30Connect(
  walletId: string,
  expectedNet: AppNetwork
): Promise<RealConnectResult> {
  if (typeof window === "undefined") return null;
  const apiName = CIP30_API_NAMES[walletId] ?? walletId;
  const ext = (window as unknown as { cardano?: Record<string, { enable?: () => Promise<unknown> }> }).cardano?.[apiName];
  if (!ext?.enable) return null;
  let cip30: {
    getNetworkId?: () => Promise<number>;
    getUsedAddresses?: () => Promise<string[]>;
    getRewardAddresses?: () => Promise<string[]>;
    getBalance?: () => Promise<string>;
  };
  try {
    cip30 = (await Promise.race([
      ext.enable(),
      new Promise((_, rej) => setTimeout(() => rej(new Error("cip30-timeout")), 8000)),
    ])) as typeof cip30;
  } catch {
    return { kind: "rejected" };
  }
  let actual = -1;
  try {
    actual = (await cip30.getNetworkId?.()) ?? -1;
  } catch {
    return null;
  }
  const ev = evaluateWalletNetwork(actual, expectedNet);
  if (!ev.ok) {
    return { kind: "wrong_network", actual, expected: ev.expected, guidance: ev.guidance };
  }
  let address = "";
  let stakeAddress = "";
  let balanceLovelace = 0;
  try {
    const used = await cip30.getUsedAddresses?.();
    if (used?.[0]) address = hexAddressToBech32(used[0], "payment", actual);
    const rewards = await cip30.getRewardAddresses?.();
    if (rewards?.[0]) stakeAddress = hexAddressToBech32(rewards[0], "stake", actual);
    const balHex = await cip30.getBalance?.();
    if (balHex) {
      const cst = await import("@meshsdk/core-cst");
      const val = cst.deserializeValue(balHex) as unknown as
        | { unit: string; quantity: string }[]
        | { coin?: string | number | bigint; lovelace?: string | number };
      const lovelace = Array.isArray(val)
        ? val.find((a) => a.unit === "lovelace")?.quantity
        : val?.coin ?? val?.lovelace;
      balanceLovelace = Number(lovelace ?? 0);
    }
  } catch {
    // Partial info is fine: network already verified.
  }
  const walletName = walletId.charAt(0).toUpperCase() + walletId.slice(1);
  return {
    kind: "connected",
    connection: {
      walletId,
      walletName,
      address,
      stakeAddress,
      networkId: actual,
      balanceLovelace,
      balanceTusdm: 0,
      real: true,
    },
  };
}

let toastId = 1;

export function AppStateProvider({
  children,
  initialSnapshot = null,
  initialSession = null,
}: {
  children: React.ReactNode;
  initialSnapshot?: ProtocolSnapshot | null;
  initialSession?: ClientSession | null;
}) {
  const [snapshot, setSnapshot] = useState<ProtocolSnapshot | null>(initialSnapshot);
  const [loading, setLoading] = useState(!initialSnapshot);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [chain, setChain] = useState<ChainState | null>(initialSnapshot?.chain ?? null);
  const [live, setLive] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [wallet, setWallet] = useState<WalletSession | null>(null);
  const [walletState, setWalletState] = useState<WalletUiState>("disconnected");
  const [walletMismatch, setWalletMismatch] = useState<{ actual: number; expected: number; guidance: string } | null>(null);
  const [wallets, setWallets] = useState<WalletDescriptor[]>([]);
  const [simulate, setSimulateState] = useState<SimulateMode>("normal");
  const [soundOn, setSoundOnState] = useState(false);
  const [hapticsOn, setHapticsOnState] = useState(false);
  const [session, setSession] = useState<ClientSession | null>(initialSession);
  const audioRef = useRef<AudioContext | null>(null);
  const lastEventRef = useRef<string>("");
  const refreshAbortRef = useRef<AbortController | null>(null);

  const pushToast = useCallback((t: Omit<Toast, "id">) => {
    const id = toastId++;
    setToasts((prev) => [...prev.slice(-4), { ...t, id }]);
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 7000);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((x) => x.id !== id));
  }, []);

  /* Fetch with dedupe: an in-flight request is reused, a newer one aborts
     the older one, and AbortError never surfaces as a load failure. */
  const refresh = useCallback(async () => {
    refreshAbortRef.current?.abort();
    const controller = new AbortController();
    refreshAbortRef.current = controller;
    try {
      const res = await fetch("/api/protocol", { cache: "no-store", signal: controller.signal });
      if (!res.ok) throw new Error(`Protocol index returned ${res.status}`);
      const data = (await res.json()) as ProtocolSnapshot;
      setSnapshot(data);
      setChain(data.chain);
      setLoadError(null);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setLoadError(e instanceof Error ? e.message : "Failed to load protocol index");
    } finally {
      if (refreshAbortRef.current === controller) {
        refreshAbortRef.current = null;
        setLoading(false);
      }
    }
  }, []);

  /* SSE subscription: only events emitted after connect are toasted;
     reconnect uses jittered exponential backoff (3s..30s). */
  useEffect(() => {
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    let attempt = 0;

    const connect = () => {
      if (closed) return;
      es = new EventSource("/api/stream");
      es.onopen = () => {
        setLive(true);
        attempt = 0;
      };
      es.onmessage = (m) => {
        try {
          const msg = JSON.parse(m.data) as { kind: string; chain?: ChainState; event?: ProtocolEvent };
          if (msg.kind === "tick" && msg.chain) {
            setChain(msg.chain);
            setLive(true);
          }
          if (msg.kind === "event" && msg.event) {
            const ev = msg.event;
            if (ev.id !== lastEventRef.current) {
              lastEventRef.current = ev.id;
              pushToast({
                title: ev.summary,
                tone:
                  ev.severity === "critical"
                    ? "error"
                    : ev.severity === "attention"
                      ? "attention"
                      : "info",
              });
              void refresh();
            }
          }
        } catch {
          // ignore malformed frames
        }
      };
      es.onerror = () => {
        setLive(false);
        es?.close();
        attempt += 1;
        const base = Math.min(30_000, 1_000 * 2 ** attempt);
        const jittered = base / 2 + Math.random() * (base / 2);
        retry = setTimeout(connect, jittered);
      };
    };
    connect();
    return () => {
      closed = true;
      es?.close();
      if (retry) clearTimeout(retry);
    };
  }, [pushToast, refresh]);

  /* Initial load + safety polling when the SSE channel is unavailable. */
  useEffect(() => {
    if (!initialSnapshot) void refresh();
    const poll = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(poll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);

  /* Restore persisted prefs. */
  useEffect(() => {
    try {
      const raw = localStorage.getItem("rhestra.prefs");
      if (raw) {
        const p = JSON.parse(raw);
        if (p.simulate) setSimulateState(p.simulate);
        if (typeof p.soundOn === "boolean") setSoundOnState(p.soundOn);
        if (typeof p.hapticsOn === "boolean") setHapticsOnState(p.hapticsOn);
        if (p.wallet) {
          setWallet(p.wallet);
          setWalletState("connected");
        }
      }
    } catch {
      // first run
    }
  }, []);

  const persistPrefs = useCallback(() => {
    try {
      localStorage.setItem(
        "rhestra.prefs",
        JSON.stringify({ simulate, soundOn, hapticsOn, wallet })
      );
    } catch {
      // storage unavailable
    }
  }, [simulate, soundOn, hapticsOn, wallet]);

  useEffect(persistPrefs, [persistPrefs]);

  const refreshSession = useCallback(async () => {
    try {
      const res = await fetch("/api/session", { cache: "no-store" });
      const data = await res.json();
      setSession(data.session?.role && data.session.role !== "visitor" ? data.session : null);
    } catch {
      // keep current state on transient failure
    }
  }, []);

  // Load the signed-in identity once on mount so role-gated UI (nav,
  // capability buttons) reflects the session cookie without a reload.
  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const setIdentity = useCallback(
    async (opts: { role: Role; orgId?: string; email?: string }) => {
      try {
        const res = await fetch("/api/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(opts),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          pushToast({
            title: "Identity change failed",
            detail: data.message ?? "The session could not be issued.",
            tone: "error",
          });
          return false;
        }
        setSession(data.session);
        pushToast({
          title: `Signed in as ${data.session.label}`,
          detail: `Role: ${data.session.role}`,
          tone: "success",
        });
        playToneRef.current?.("confirm");
        return true;
      } catch {
        pushToast({ title: "Identity change failed", detail: "Network error while issuing the session. Try again.", tone: "error" });
        return false;
      }
    },
    [pushToast]
  );

  const signOutSession = useCallback(async () => {
    try {
      await fetch("/api/session", { method: "DELETE" });
    } catch {
      // Cookie clearing is best-effort; local state resets regardless.
    } finally {
      setSession(null);
      pushToast({ title: "Signed out", detail: "Read-only visitor session.", tone: "info" });
    }
  }, [pushToast]);

  const discoverWallets = useCallback(async (mode: SimulateMode) => {
    // Real CIP-30 extensions first. The server has no way to see a browser
    // wallet, so /api/wallet is only the explicitly-enabled demo registry.
    const browser = mode === "normal" ? discoverBrowserWallets() : [];
    if (browser.length > 0) {
      setWallets(browser);
      return browser;
    }
    try {
      const res = await fetch(`/api/wallet?simulate=${mode}`);
      if (!res.ok) throw new Error(`Wallet discovery returned ${res.status}`);
      const data = await res.json();
      const list = Array.isArray(data.wallets) ? (data.wallets as WalletDescriptor[]) : [];
      setWallets(list);
      return list;
    } catch {
      setWallets([]);
      setWalletState("unavailable");
      pushToast({ title: "Wallet discovery failed", detail: "Could not reach the wallet service. Try again shortly.", tone: "error" });
      return [];
    }
  }, [pushToast]);

  const playTone = useCallback(
    (tone: ToneName) => {
      if (!soundOn) return;
      try {
        audioRef.current ??= new AudioContext();
        const ctx = audioRef.current;
        if (ctx.state === "suspended") void ctx.resume();
        const now = ctx.currentTime;
        const spec: Record<ToneName, { freq: number[]; dur: number; type: OscillatorType }> = {
          confirm: { freq: [523.25, 659.25], dur: 0.16, type: "sine" },
          allocation: { freq: [392, 523.25], dur: 0.18, type: "sine" },
          settlement: { freq: [523.25, 659.25, 783.99], dur: 0.24, type: "sine" },
          warning: { freq: [311.13, 233.08], dur: 0.22, type: "triangle" },
        };
        const { freq, dur, type } = spec[tone];
        freq.forEach((f, i) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = type;
          osc.frequency.value = f;
          const t0 = now + i * dur * 0.7;
          gain.gain.setValueAtTime(0.0001, t0);
          gain.gain.exponentialRampToValueAtTime(0.06, t0 + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
          osc.connect(gain).connect(ctx.destination);
          osc.start(t0);
          osc.stop(t0 + dur + 0.05);
        });
      } catch {
        // audio unavailable
      }
    },
    [soundOn]
  );
  const playToneRef = useRef(playTone);
  playToneRef.current = playTone;

  const buzz = useCallback(
    (pattern: number[] = [12]) => {
      if (!hapticsOn) return;
      try {
        navigator.vibrate?.(pattern);
      } catch {
        // unsupported
      }
    },
    [hapticsOn]
  );
  const buzzRef = useRef(buzz);
  buzzRef.current = buzz;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  const upgradeSessionIfVisitor = useCallback(async (walletName: string) => {
    if (sessionRef.current && sessionRef.current.role !== "visitor") return;
    try {
      const res2 = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "member", label: `${walletName} member` }),
      });
      if (res2.ok) {
        const d2 = await res2.json();
        if (d2.ok) setSession(d2.session);
      }
    } catch {
      // Wallet stays connected; identity can be set from the top bar.
    }
  }, []);

  const connectWallet = useCallback(
    async (walletId: string, mode: SimulateMode) => {
      setWalletState("connecting");
      setWalletMismatch(null);
      // Real CIP-30 extension present? Use it (network-checked) instead of
      // the simulated descriptor. No extension -> simulated path below.
      const expectedNet: AppNetwork =
        snapshotRef.current?.chain?.network === "mainnet" ? "mainnet" : "preprod";
      const real = await tryRealCip30Connect(walletId, expectedNet);
      if (real?.kind === "wrong_network") {
        setWalletState("wrong_network");
        setWalletMismatch({ actual: real.actual, expected: real.expected, guidance: real.guidance });
        pushToast({ title: "Wallet on the wrong network", detail: real.guidance, tone: "error" });
        playToneRef.current?.("warning");
        return false;
      }
      if (real?.kind === "rejected") {
        setWalletState("rejected");
        pushToast({
          title: "Wallet connection failed",
          detail: "The CIP-30 enable() request was declined in the wallet. Nothing was signed or submitted.",
          tone: "error",
        });
        playToneRef.current?.("warning");
        return false;
      }
      if (real?.kind === "connected") {
        setWallet(real.connection);
        setWalletState("connected");
        pushToast({
          title: `${real.connection.walletName} connected on ${expectedNet}`,
          detail: (real.connection.address || "address unavailable").slice(0, 24) + "\u2026",
          tone: "success",
        });
        playToneRef.current?.("confirm");
        buzzRef.current?.();
        await upgradeSessionIfVisitor(real.connection.walletName);
        return true;
      }
      try {
        const res = await fetch("/api/wallet", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "connect", walletId, simulate: mode }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          const code = data.code ?? "unavailable";
          setWalletState(
            code === "rejected"
              ? "rejected"
              : code === "wrong_network"
                ? "wrong_network"
                : code === "timeout"
                  ? "timeout"
                  : "unavailable"
          );
          pushToast({
            title: "Wallet connection failed",
            detail: data.message ?? "The wallet could not be connected.",
            tone: "error",
          });
          playToneRef.current?.("warning");
          return false;
        }
        setWallet(data.connection);
        setWalletState("connected");
        pushToast({
          title: `${data.connection.walletName} connected on preprod`,
          detail: data.connection.address.slice(0, 24) + "…",
          tone: "success",
        });
        playToneRef.current?.("confirm");
        buzzRef.current?.();
        // Connecting a wallet implies an organization identity for RBAC.
        // (No side effects inside a state updater: StrictMode may invoke
        // updaters twice, which would double-issue the session.)
        await upgradeSessionIfVisitor(data.connection.walletName);
        return true;
      } catch {
        setWalletState("unavailable");
        pushToast({
          title: "Wallet connection failed",
          detail: "Network error while contacting the wallet service.",
          tone: "error",
        });
        playToneRef.current?.("warning");
        return false;
      }
    },
    [pushToast]
  );

  const disconnectWallet = useCallback(() => {
    setWallet(null);
    setWalletState("disconnected");
    setToasts((prev) => [...prev, { id: toastId++, title: "Wallet disconnected", tone: "info" }]);
  }, []);

  const setSimulate = useCallback((m: SimulateMode) => setSimulateState(m), []);
  const setSoundOn = useCallback((v: boolean) => setSoundOnState(v), []);
  const setHapticsOn = useCallback((v: boolean) => setHapticsOnState(v), []);

  const stale = useMemo(() => {
    if (!snapshot || !live) return false;
    return Date.now() - snapshot.serverTime > 60_000;
  }, [snapshot, live]);

  const canDo = useCallback((action: CapabilityAction) => can(action, session?.role ?? "visitor"), [session]);

  const value: AppState = useMemo(
    () => ({
      snapshot,
      loading,
      loadError,
      stale,
      refresh,
      chain,
      live,
      toasts,
      pushToast,
      dismissToast,
      wallet,
      walletState,
      wallets,
      discoverWallets,
      connectWallet,
      disconnectWallet,
      walletMismatch,
      simulate,
      setSimulate,
      soundOn,
      setSoundOn,
      hapticsOn,
      setHapticsOn,
      playTone,
      buzz,
      session,
      refreshSession,
      setIdentity,
      signOutSession,
      can: canDo,
    }),
    [
      snapshot, loading, loadError, stale, refresh, chain, live, toasts, pushToast,
      dismissToast, wallet, walletState, wallets, discoverWallets, connectWallet,
      disconnectWallet, simulate, setSimulate, soundOn, setSoundOn, hapticsOn,
      setHapticsOn, playTone, buzz, session, refreshSession, setIdentity,
      signOutSession, canDo,
    ]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/* ------------------------------------------------------------------ */
/* Convenience selectors                                               */
/* ------------------------------------------------------------------ */

export function useCommitment(id: string | null) {
  const { snapshot } = useAppState();
  return useMemo(
    () => (snapshot && id ? snapshot.commitments.find((c) => c.id === id) ?? null : null),
    [snapshot, id]
  );
}
