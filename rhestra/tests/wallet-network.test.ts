import { describe, expect, it } from "vitest";
import {
  bech32Encode,
  evaluateWalletNetwork,
  expectedNetworkId,
  hexAddressToBech32,
} from "@/lib/client/wallet-network";

describe("wallet network awareness", () => {
  it("maps app networks to CIP-30 network ids", () => {
    expect(expectedNetworkId("preprod")).toBe(0);
    expect(expectedNetworkId("mainnet")).toBe(1);
  });

  it("accepts matching networks", () => {
    expect(evaluateWalletNetwork(0, "preprod").ok).toBe(true);
    expect(evaluateWalletNetwork(1, "mainnet").ok).toBe(true);
  });

  it("blocks mismatches with switch guidance, before any signing", () => {
    const mainnetWallet = evaluateWalletNetwork(1, "preprod");
    expect(mainnetWallet.ok).toBe(false);
    expect(mainnetWallet.guidance).toMatch(/Switch the network inside your wallet/);
    expect(mainnetWallet.guidance).toMatch(/nothing was signed/);
    const testnetWalletOnMainnet = evaluateWalletNetwork(0, "mainnet");
    expect(testnetWalletOnMainnet.ok).toBe(false);
    expect(testnetWalletOnMainnet.guidance).toMatch(/Preprod|mainnet/);
  });

  it("bech32-encodes the BIP-173 empty-data vector", () => {
    // Canonical BIP-173 valid checksum: hrp "a" + empty data -> "a12uel5l".
    expect(bech32Encode("a", "")).toBe("a12uel5l");
  });

  it("encodes hex addresses with network-appropriate hrps", () => {
    const paymentHex = "01" + "00".repeat(28) + "00".repeat(28);
    expect(hexAddressToBech32(paymentHex, "payment", 0).startsWith("addr_test1")).toBe(true);
    expect(hexAddressToBech32(paymentHex, "payment", 1).startsWith("addr1")).toBe(true);
    const stakeHex = "e1" + "00".repeat(28);
    expect(hexAddressToBech32(stakeHex, "stake", 0).startsWith("stake_test1")).toBe(true);
  });
});
