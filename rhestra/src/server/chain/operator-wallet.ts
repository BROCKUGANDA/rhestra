import { existsSync, readFileSync, statSync } from "fs";
import path from "path";
import {
  BlockfrostProvider,
  KoiosProvider,
  MeshWallet,
  deserializeAddress,
  type IFetcher,
  type ISubmitter,
} from "@meshsdk/core";
import { config } from "@/server/config";
import { logger } from "@/server/logger";

const log = logger("chain:operator-wallet");

/**
 * Server-side operator wallet for real preprod publishing.
 *
 * Security contract:
 * - The mnemonic is read from env (RHSTRA_OPERATOR_MNEMONIC /
 *   RHESTRA_OPERATOR_MNEMONIC) or a wallet file
 *   (RHESTRA_OPERATOR_WALLET_FILE / RHSTRA_OPERATOR_WALLET_FILE, JSON
 *   `{ "mnemonic": [...] }` in MeshWallet format, or plain words).
 * - The Demeter provider key comes from DEMETER_KEY / DEMETER_API_KEY,
 *   else a key file (RHESTRA_DEMETER_KEY_FILE, default the WSL test
 *   wallet's demeter.key), else KOIOS_PREPROD_KEY via KoiosProvider.
 * - Secrets are read in-process only, cached per process, and NEVER
 *   logged, returned from any API, or exported. This module exports no
 *   function that returns the mnemonic or provider key.
 * - When no wallet is configured the feature is disabled: callers must
 *   answer 404 (like the demo-session gate) without constructing a
 *   provider or wallet. `isOperatorWalletConfigured()` is the cheap
 *   env-only check that makes that possible; nothing is constructed
 *   until `getOperatorWallet()` is actually called.
 * - Network follows RHESTRA_CHAIN_MODE: preprod (id 0) or mainnet
 *   (id 1). Mainnet requires its OWN wallet env
 *   (RHSTRA_OPERATOR_WALLET_FILE_MAINNET / RHSTRA_OPERATOR_MNEMONIC_MAINNET)
 *   — the preprod wallet file is never silently reused for mainnet
 *   writes. See docs/ONCHAIN-PUBLISH.md before any mainnet use.
 */

export type OperatorProvider = IFetcher & ISubmitter;

export interface OperatorContext {
  provider: OperatorProvider;
  wallet: MeshWallet;
  /** Operator payment address (bech32). Public. */
  address: string;
  /** Operator payment key hash (hex, 56 chars). Public. */
  pkh: string;
  providerKind: "demeter-blockfrost" | "koios";
  /** Chain mode this operator was constructed for. */
  mode?: "preprod" | "mainnet";
  /** MeshWallet network id (0 preprod, 1 mainnet). */
  networkId?: 0 | 1;
  /** MeshTxBuilder network literal for this operator's chain. */
  txNetwork?: "preprod" | "mainnet";
}

export type OperatorNetworkMode = "preprod" | "mainnet";

/** Single source of truth for operator network selection. */
export function operatorNetworkMode(): OperatorNetworkMode {
  if (config.chainMode?.trim().toLowerCase() === "mainnet") return "mainnet";
  if (envValue(["CARDANO_NETWORK"])?.trim().toLowerCase() === "mainnet") return "mainnet";
  return "preprod";
}

export function operatorNetworkId(mode: OperatorNetworkMode = operatorNetworkMode()): 0 | 1 {
  return mode === "mainnet" ? 1 : 0;
}

const MNEMONIC_ENVS = ["RHSTRA_OPERATOR_MNEMONIC", "RHESTRA_OPERATOR_MNEMONIC"] as const;
const WALLET_FILE_ENVS = [
  "RHESTRA_OPERATOR_WALLET_FILE",
  "RHSTRA_OPERATOR_WALLET_FILE",
] as const;
const MAINNET_MNEMONIC_ENVS = ["RHSTRA_OPERATOR_MNEMONIC_MAINNET", "RHESTRA_OPERATOR_MNEMONIC_MAINNET"] as const;
const MAINNET_WALLET_FILE_ENVS = [
  "RHSTRA_OPERATOR_WALLET_FILE_MAINNET",
  "RHESTRA_OPERATOR_WALLET_FILE_MAINNET",
] as const;
const DEFAULT_DEMETER_KEY_FILE = "/home/vader/rhestra-preprod-wallet/demeter.key";

function envValue(names: readonly string[]): string | undefined {
  for (const name of names) {
    const v = process.env[name]?.trim();
    if (v) return v;
  }
  return undefined;
}

/** Wallet file path from env (either spelling), if set, for the mode. */
export function operatorWalletFilePath(mode: OperatorNetworkMode = operatorNetworkMode()): string | undefined {
  return envValue(mode === "mainnet" ? MAINNET_WALLET_FILE_ENVS : WALLET_FILE_ENVS);
}

/**
 * Resolve a possibly-WSL path for the current platform. On Windows a
 * POSIX path under /home/<user>/... is served via the WSL UNC share
 * (\\wsl.localhost\<distro>\home\<user>\...), which Node's fs reads
 * transparently — the file itself stays in the WSL home (mode 600),
 * never copied into the repo or onto the Windows filesystem.
 */
export function resolveOperatorPath(p: string): string {
  if (process.platform !== "win32") return p;
  if (/^[a-zA-Z]:[\\/]/.test(p) || p.startsWith("\\\\")) return p;
  if (p.startsWith("/home/")) {
    const distro = process.env.RHESTRA_WSL_DISTRO?.trim() || "Ubuntu";
    return `\\\\wsl.localhost\\${distro}\\${p.replace(/^\//, "").replace(/\//g, "\\")}`;
  }
  return p;
}

/** True when an operator wallet is configured (env or existing file).
 *  Env-only + one existsSync; constructs nothing. */
export function isOperatorWalletConfigured(): boolean {
  if (envValue(MNEMONIC_ENVS)) return true;
  const file = operatorWalletFilePath();
  if (!file) return false;
  return existsSync(resolveOperatorPath(file));
}

/**
 * Best-practice guard: secret files (mnemonic / provider key) must not be
 * group/world-readable on POSIX filesystems (mode & 0o077). Windows ACLs
 * are not mode bits, so this is a no-op there — the WSL wallet file keeps
 * its 0600 mode inside WSL. Throws with the path only, never file contents.
 */
export function assertSecretFilePermissions(resolvedPath: string): void {
  if (process.platform === "win32") return;
  try {
    const { mode } = statSync(resolvedPath);
    if (mode & 0o077) {
      throw new Error(
        `Secret file ${resolvedPath} is group/world-readable (mode ${((mode & 0o777).toString(8))}); run: chmod 600 on the file.`
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Secret file")) throw err;
    // Missing/unreadable file: let the caller's normal not-found handling apply.
  }
}

/** Load mnemonic words from env or wallet file. Internal to this module
 *  and the publish service; the returned array must never be logged. */
export function loadOperatorMnemonicWords(mode: OperatorNetworkMode = operatorNetworkMode()): string[] {
  const fromEnv = envValue(mode === "mainnet" ? MAINNET_MNEMONIC_ENVS : MNEMONIC_ENVS);
  if (fromEnv) return fromEnv.split(/\s+/).filter(Boolean);
  const file = operatorWalletFilePath(mode);
  if (!file) {
    throw new Error(
      mode === "mainnet"
        ? "Mainnet operator wallet is not configured (set RHSTRA_OPERATOR_WALLET_FILE_MAINNET or RHSTRA_OPERATOR_MNEMONIC_MAINNET)."
        : "Operator wallet is not configured."
    );
  }
  const resolved = resolveOperatorPath(file);
  assertSecretFilePermissions(resolved);
  const raw = readFileSync(resolved, "utf8").trim();
  try {
    const parsed = JSON.parse(raw) as { mnemonic?: unknown };
    if (Array.isArray(parsed.mnemonic)) {
      return parsed.mnemonic.map((w) => String(w)).filter(Boolean);
    }
  } catch {
    /* plain-words file */
  }
  return raw.split(/\s+/).filter(Boolean);
}

/** Demeter preprod key from env or key file; undefined when neither. */
export function loadDemeterKey(): string | undefined {
  const fromEnv = envValue(["DEMETER_KEY", "DEMETER_API_KEY"]);
  if (fromEnv) return fromEnv;
  const file =
    envValue(["RHESTRA_DEMETER_KEY_FILE"]) ?? DEFAULT_DEMETER_KEY_FILE;
  // Do NOT path.normalize a POSIX /home/... path on Windows first: it
  // rewrites separators to "\" and defeats resolveOperatorPath's WSL
  // UNC mapping, silently falling back to keyless Koios (no Plutus
  // evaluation -> wrong ex-units -> ledger refusal on script spends).
  const resolved = file.startsWith("/") ? resolveOperatorPath(file) : resolveOperatorPath(path.normalize(file));
  if (existsSync(resolved)) {
    assertSecretFilePermissions(resolved);
    const key = readFileSync(resolved, "utf8").trim();
    if (key) return key;
  }
  return undefined;
}

/**
 * Failover wrapper (Cardano production guidance: Mesh has no built-in
 * multi-provider, so compose behind IFetcher/ISubmitter). Read methods
 * (`fetch*`) try the primary provider and fall through to the fallback
 * on ANY error (including auth — a bad Demeter key should degrade to
 * keyless Koios reads, not outage). Writes (`submitTx`, evaluators,
 * listeners) always stay on the primary: silently submitting through a
 * second provider would break the submit-uncertain reconciliation
 * contract (the tx hash would exist on a backend we do not poll the
 * same way). Latest protocol parameters are cached 30s (slow-changing
 * read; cuts a call from most builds).
 */
export function withProviderFailover(primary: OperatorProvider, fallback: OperatorProvider): OperatorProvider {
  let ppCache: { at: number; value: unknown } | null = null;
  return new Proxy(primary, {
    get(target, prop) {
      const val = Reflect.get(target, prop, target);
      if (typeof val !== "function") return val;
      if (prop === "fetchProtocolParameters") {
        return async (...args: unknown[]) => {
          if (args.length === 0 && ppCache && Date.now() - ppCache.at < 30_000) {
            return structuredClone(ppCache.value);
          }
          const v = await (val as (...a: unknown[]) => Promise<unknown>).apply(target, args);
          if (args.length === 0) ppCache = { at: Date.now(), value: v };
          return v;
        };
      }
      if (typeof prop !== "string" || !prop.startsWith("fetch")) {
        return (val as (...a: unknown[]) => unknown).bind(target);
      }
      return async (...args: unknown[]) => {
        try {
          return await (val as (...a: unknown[]) => Promise<unknown>).apply(target, args);
        } catch (err) {
          log.warn("provider read failed, falling back", { method: prop, detail: err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160) });
          const fb = Reflect.get(fallback, prop, fallback);
          if (typeof fb !== "function") throw err;
          return await (fb as (...a: unknown[]) => Promise<unknown>).apply(fallback, args);
        }
      };
    },
  }) as OperatorProvider;
}

export function createOperatorProvider(): { provider: OperatorProvider; kind: OperatorContext["providerKind"] } {
  // Mainnet (explicit CARDANO_NETWORK=mainnet only): Demeter mainnet port
  // first (its own per-network key), else Koios mainnet (JWT is cross-network).
  if (operatorNetworkMode() === "mainnet") {
    const mainnetDemeterKey = envValue(["DEMETER_MAINNET_KEY"]);
    if (mainnetDemeterKey) {
      const primary = new BlockfrostProvider(
        `https://${mainnetDemeterKey}.cardano-mainnet.blockfrost-m1.dmtr.host/api/v0`
      ) as unknown as OperatorProvider;
      const fbKey = config.koiosMainnetKey;
      const fallback = (fbKey ? new KoiosProvider("api", fbKey) : new KoiosProvider("api")) as unknown as OperatorProvider;
      return { provider: withProviderFailover(primary, fallback), kind: "demeter-blockfrost" };
    }
    const mainnetKoiosKey = config.koiosMainnetKey;
    // Mesh's Koios mainnet network id is "api" (-> https://api.koios.rest/api/v1).
    return {
      provider: (mainnetKoiosKey
        ? new KoiosProvider("api", mainnetKoiosKey)
        : new KoiosProvider("api")) as unknown as OperatorProvider,
      kind: "koios",
    };
  }
  const demeterKey = loadDemeterKey();
  if (demeterKey) {
    // Demeter preprod Blockfrost port: key as first host label (the
    // documented Mesh route; Mesh BlockfrostProvider sends no key header).
    const primary = new BlockfrostProvider(
      `https://${demeterKey}.cardano-preprod.blockfrost-m1.dmtr.host/api/v0`
    ) as unknown as OperatorProvider;
    const fbKey = config.koiosPreprodKey;
    const fallback = (fbKey ? new KoiosProvider("preprod", fbKey) : new KoiosProvider("preprod")) as unknown as OperatorProvider;
    return { provider: withProviderFailover(primary, fallback), kind: "demeter-blockfrost" };
  }
  const koiosKey = config.koiosPreprodKey;
  const provider = koiosKey
    ? new KoiosProvider("preprod", koiosKey)
    : new KoiosProvider("preprod");
  return {
    provider: provider as unknown as OperatorProvider,
    kind: "koios",
  };
}

let cached: Promise<OperatorContext> | null = null;

/** Lazily construct (once per process) the provider + operator wallet.
 *  Throws a ProviderAuthError-shaped Error when the provider rejects
 *  the key; secret values are never included in error messages. */
export async function getOperatorWallet(): Promise<OperatorContext> {
  cached ??= (async () => {
    if (config.chainMode?.trim().toLowerCase() === "simulated") {
      throw new Error("Operator wallet unavailable in simulated chain mode.");
    }
    const mode = operatorNetworkMode();
    const { provider, kind } = createOperatorProvider();
    const words = loadOperatorMnemonicWords(mode);
    const wallet = new MeshWallet({
      networkId: operatorNetworkId(mode),
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words },
    });
    await wallet.init();
    const address = await wallet.getChangeAddress();
    const { pubKeyHash } = deserializeAddress(address);
    if (!pubKeyHash) throw new Error("Operator wallet has no payment key hash.");
    log.info("operator wallet ready", { providerKind: kind, mode, address: `${address.slice(0, 20)}…` });
    return {
      provider, wallet, address, pkh: pubKeyHash, providerKind: kind,
      mode, networkId: operatorNetworkId(mode), txNetwork: mode,
    };
  })();
  return cached;
}

/** Test seam: drop the cached wallet/provider so env changes take effect. */
export function resetOperatorWalletForTests(): void {
  cached = null;
}

/** True when an error message looks like a provider auth failure (401/403). */
export function isProviderAuthError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /\b401\b|\b403\b|unauthori[sz]ed|invalid api key|forbidden/i.test(msg);
}
