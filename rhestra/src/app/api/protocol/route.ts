import { NextResponse } from "next/server";
import { getChain, getState } from "@/server/store";
import { config } from "@/server/config";
import { isOperatorWalletConfigured } from "@/server/chain/operator-wallet";

export const dynamic = "force-dynamic";

export async function GET() {
  const s = getState();
  return NextResponse.json({
    chain: getChain().snapshot(),
    params: s.params,
    commitments: s.commitments,
    pools: s.pools,
    reservations: s.reservations,
    organizations: s.organizations,
    events: s.events.slice(0, 80),
    serverTime: Date.now(),
    // Boolean readiness flags only (no secret values): diagnosable from the
    // browser to see why on-chain publish/fund may still be gated.
    serverConfig: {
      chainMode: config.chainMode ?? null,
      walletConfigured: isOperatorWalletConfigured(),
      koiosPreprodKeySet: Boolean(config.koiosPreprodKey),
      demeterKeySet: Boolean(process.env.DEMETER_KEY?.trim() || process.env.DEMETER_API_KEY?.trim()),
      treasuryAddressSet: Boolean(config.treasuryAddress),
      // Names only (never values): catches misspellings / wrong-service sets.
      envNamesPresent: Object.keys(process.env)
        .filter((k) => /OPERATOR|MNEMONIC|KOIOS|DEMETER|TREASURY/i.test(k))
        .sort(),
    },
  });
}
