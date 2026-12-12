/**
 * Preprod genesis parameters for slot conversion and script
 * parameterisation. Mirrors off-chain/deploy-preprod.mjs + DEPLOYMENT.md:
 * the validator computes posix(slot) = system_start_ms + slot *
 * slot_length_ms, and Mesh maps slots via SLOT_CONFIG_NETWORK.preprod
 * (zeroTime 1655683200000 at zeroSlot 86400, slotLength 1000). For all
 * three to agree: system_start_ms = 1655683200000, slot_length_ms = 1000.
 * (Raw Koios `systemstart` is the Byron genesis and must NOT be used —
 * it shifts every deadline by 19 days. See DEPLOYMENT.md.)
 *
 * Env overrides (PREPROD_SYSTEM_START_MS / PREPROD_SLOT_LENGTH_MS) are
 * read live on every call so operators/tests can pin them without a
 * rebuild; invalid values fall back to the verified defaults.
 */
export const DEFAULT_SYSTEM_START_MS = 1655683200000n;
export const DEFAULT_SLOT_LENGTH_MS = 1000n;
/**
 * Mainnet linearised start (Mesh SLOT_CONFIG_NETWORK.mainnet: zeroTime
 * 1596059091000 at zeroSlot 4492800, slotLength 1000), expressed in the
 * same system_start + slot*length form: 1596059091000 - 4492800*1000.
 */
export const DEFAULT_MAINNET_SYSTEM_START_MS = 1591566291000n;
export const DEFAULT_MAINNET_SLOT_LENGTH_MS = 1000n;

export function isMainnetMode(): boolean {
  return process.env.RHESTRA_CHAIN_MODE?.trim().toLowerCase() === "mainnet";
}

function envBigInt(name: string, fallback: bigint): bigint {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  try {
    const v = BigInt(raw);
    return v > 0n ? v : fallback;
  } catch {
    return fallback;
  }
}

export function systemStartMs(): bigint {
  if (isMainnetMode()) return envBigInt("MAINNET_SYSTEM_START_MS", DEFAULT_MAINNET_SYSTEM_START_MS);
  return envBigInt("PREPROD_SYSTEM_START_MS", DEFAULT_SYSTEM_START_MS);
}

export function slotLengthMs(): bigint {
  if (isMainnetMode()) return envBigInt("MAINNET_SLOT_LENGTH_MS", DEFAULT_MAINNET_SLOT_LENGTH_MS);
  return envBigInt("PREPROD_SLOT_LENGTH_MS", DEFAULT_SLOT_LENGTH_MS);
}

/** Wall-clock epoch ms -> absolute preprod slot (floor division). */
export function timestampToSlot(epochMs: number): number {
  const diff = BigInt(Math.trunc(epochMs)) - systemStartMs();
  const len = slotLengthMs();
  const slot = diff >= 0n ? diff / len : -((-diff + len - 1n) / len);
  return Number(slot);
}

/** Absolute preprod slot -> wall-clock epoch ms. */
export function slotToTimestamp(slot: number): number {
  return Number(systemStartMs() + BigInt(Math.trunc(slot)) * slotLengthMs());
}

/** Block explorer (cexplorer) transaction page for the active network. */
export function explorerTxUrl(txHash: string): string {
  return isMainnetMode()
    ? `https://cexplorer.io/tx/${txHash}`
    : `https://preprod.cexplorer.io/tx/${txHash}`;
}
