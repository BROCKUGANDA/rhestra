/**
 * Browser-wallet network awareness (pure helpers, unit-tested).
 *
 * CIP-30 wallets report a network id (mainnet = 1, any testnet = 0).
 * A dApp cannot switch a wallet's network programmatically — the user must
 * switch inside the wallet extension. These helpers decide what the app
 * should do with the reported id: proceed, or stop with switch guidance
 * before anything is signed (signing on the wrong network would build a
 * transaction the ledger/evaluator rejects or, worse, targets the wrong
 * chain's UTXOs).
 */

export type AppNetwork = "preprod" | "mainnet";

export function expectedNetworkId(network: AppNetwork): number {
  return network === "mainnet" ? 1 : 0;
}

export function networkName(networkId: number): string {
  return networkId === 1 ? "mainnet" : "testnet (preprod/preview are indistinguishable by id)";
}

export interface NetworkEvaluation {
  ok: boolean;
  actual: number;
  expected: number;
  guidance: string;
}

export function evaluateWalletNetwork(actualId: number, expectedNetwork: AppNetwork): NetworkEvaluation {
  const expected = expectedNetworkId(expectedNetwork);
  if (actualId === expected) {
    return { ok: true, actual: actualId, expected, guidance: "" };
  }
  const expectedLabel = expectedNetwork === "mainnet" ? "Cardano mainnet" : "Cardano Preprod testnet";
  return {
    ok: false,
    actual: actualId,
    expected,
    guidance:
      `Your wallet is on ${networkName(actualId)} (network id ${actualId}), but RHESTRA is running on ` +
      `${expectedLabel} (network id ${expected}). Switch the network inside your wallet extension, ` +
      `then reconnect — dApps cannot switch a wallet's network for you, and nothing was signed.`,
  };
}

/* Minimal BIP-173 bech32 encoder (hex bytes -> bech32), sufficient for
 * CIP-30 hex addresses returned by getUsedAddresses/getRewardAddresses. */

const BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

function bech32Polymod(values: number[]): number {
  let chk = 1;
  const gen = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  for (const v of values) {
    const top = chk >>> 25;
    chk = (((chk & 0x1ffffff) << 5) ^ v) >>> 0;
    for (let i = 0; i < 5; i++) {
      if ((top >>> i) & 1) chk = (chk ^ gen[i]) >>> 0;
    }
  }
  return chk;
}

function convertBits(data: Uint8Array, from: number, to: number): number[] {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  const maxv = (1 << to) - 1;
  for (const b of data) {
    acc = (acc << from) | b;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >> bits) & maxv);
    }
  }
  return out;
}

export function bech32Encode(hrp: string, dataHex: string): string {
  const bytes = Uint8Array.from(Buffer.from(dataHex, "hex"));
  const values = convertBits(bytes, 8, 5);
  const prefix = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat(0, ...[...hrp].map((c) => c.charCodeAt(0) & 31));
  const polymod = bech32Polymod(prefix.concat(values, [0, 0, 0, 0, 0, 0])) ^ 1;
  const checksum = [...Array(6)].map((_, i) => (polymod >>> (5 * (5 - i))) & 31);
  return hrp + "1" + values.concat(checksum).map((v) => BECH32_CHARSET[v]).join("");
}

export function hexAddressToBech32(hex: string, kind: "payment" | "stake", networkId: number): string {
  const hrp = kind === "payment" ? (networkId === 1 ? "addr" : "addr_test") : networkId === 1 ? "stake" : "stake_test";
  return bech32Encode(hrp, hex);
}
