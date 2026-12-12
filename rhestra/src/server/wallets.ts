import { getState, getChain } from "./store";
import type { ChainState, WalletDescriptor } from "@/lib/protocol/types";

/**
 * CIP-30-shaped wallet layer (simulated).
 *
 * The descriptors mirror what `window.cardano.{apiName}.enable()` would
 * return on preprod: a network id, balance in lovelace, used address. The
 * demo exposes deliberate failure modes so every wallet state in the design
 * system can be exercised: unavailable, rejected, wrong network, timeout,
 * insufficient ADA for fees.
 */

export type SimulateMode =
  | "normal"
  | "no_wallets"
  | "rejected"
  | "wrong_network"
  | "timeout"
  | "insufficient_ada";

const descriptors: WalletDescriptor[] = [
  {
    id: "nami",
    name: "Nami",
    apiName: "nami",
    iconGlyph: "N",
    available: true,
    supportedNetworks: ["preprod", "mainnet"],
    balanceLovelace: 648_250_000,
    balanceTusdm: 12_500_000,
    address: "addr_test1qzkeziah0oku4for7ucm5e2g8v3k9m4pdlqz",
    stakeAddress: "stake_test1uzkeziah0stakedlqz",
  },
  {
    id: "eternl",
    name: "Eternl",
    apiName: "eternl",
    iconGlyph: "E",
    available: true,
    supportedNetworks: ["preprod"],
    balanceLovelace: 1_913_400_000,
    balanceTusdm: 48_000_000,
    address: "addr_test1qzeternl0k7ucm5e2g8v3k9m4pdlqz",
    stakeAddress: "stake_test1uzeternlstakedlqz",
  },
  {
    id: "lace",
    name: "Lace",
    apiName: "lace",
    iconGlyph: "L",
    available: true,
    supportedNetworks: ["preprod", "mainnet"],
    balanceLovelace: 427_900_000,
    balanceTusdm: 0,
    address: "addr_test1qzlace0q7ucm5e2g8v3k9m4pdlqz",
    stakeAddress: "stake_test1uzlacestakedlqz",
  },
  {
    id: "vespr",
    name: "Vespr",
    apiName: "vespr",
    iconGlyph: "V",
    available: true,
    supportedNetworks: ["preprod"],
    balanceLovelace: 96_120_000,
    balanceTusdm: 6_400_000,
    address: "addr_test1qzvespr07ucm5e2g8v3k9m4pdlqz",
    stakeAddress: "stake_test1uzvesprstakedlqz",
  },
];

export function discoverWallets(mode: SimulateMode): WalletDescriptor[] {
  if (mode === "no_wallets") return [];
  return descriptors;
}

export interface WalletConnection {
  walletId: string;
  walletName: string;
  address: string;
  stakeAddress: string;
  networkId: number;
  balanceLovelace: number;
  balanceTusdm: number;
}

export async function connectWallet(
  walletId: string,
  mode: SimulateMode
): Promise<{ ok: true; connection: WalletConnection } | { ok: false; code: string; message: string }> {
  if (mode === "timeout") {
    await new Promise((r) => setTimeout(r, 2200));
    return { ok: false, code: "timeout", message: "Wallet provider did not respond within the timeout window." };
  }
  if (mode === "rejected") {
    return { ok: false, code: "rejected", message: "Connection request rejected in the wallet." };
  }
  if (mode === "no_wallets") {
    return { ok: false, code: "unavailable", message: "No CIP-30 wallets are discovered in this session." };
  }
  const w = descriptors.find((d) => d.id === walletId);
  if (!w) return { ok: false, code: "unavailable", message: "Wallet not discovered." };
  if (mode === "wrong_network") {
    return {
      ok: false,
      code: "wrong_network",
      message: "Wallet is on mainnet; RHESTRA demo expects preprod (network id 0).",
    };
  }
  let balance = w.balanceLovelace;
  if (mode === "insufficient_ada") balance = 240_000;
  const chain = getChain();
  return {
    ok: true,
    connection: {
      walletId: w.id,
      walletName: w.name,
      address: w.address,
      stakeAddress: w.stakeAddress,
      networkId: 0,
      balanceLovelace: balance,
      balanceTusdm: w.balanceTusdm,
    },
  };
}

/** Sign + submit simulation: checks fee coverage before constructing. */
export function signAndSubmit(params: {
  mode: SimulateMode;
  amountLovelace: number;
  purpose: string;
}): { ok: true; txHash: string; feeLovelace: number } | { ok: false; code: string; message: string } {
  if (params.mode === "wrong_network") {
    return {
      ok: false,
      code: "wrong_network",
      message:
        "Wallet is on mainnet; RHESTRA expects preprod (network id 0). Switch the wallet network and retry — nothing was signed.",
    };
  }
  const FEE = 174_833;
  const MIN_UTXO = 1_000_000;
  if (params.mode === "insufficient_ada") {
    const need = params.amountLovelace + FEE;
    return {
      ok: false,
      code: "insufficient_ada",
      message: `Insufficient ADA: this action requires ${(need / 1_000_000).toFixed(2)} ADA including fee and minimum UTxO, but the connected wallet holds 0.24 ADA.`,
    };
  }
  if (params.mode === "timeout") {
    return { ok: false, code: "timeout", message: "Transaction submission timed out at the provider." };
  }
  const tx = getChain().txRef("fund", params.purpose);
  return { ok: true, txHash: tx.txHash, feeLovelace: FEE };
}

export function walletSummaries(): { wallets: WalletDescriptor[]; network: ChainState } {
  return { wallets: discoverWallets("normal"), network: getChain().snapshot() };
}

export function organizationSummaries() {
  return getState().organizations;
}
