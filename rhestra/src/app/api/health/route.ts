import { NextResponse } from "next/server";
import { getChain, getState } from "@/server/store";
import { paymentProviderInfo } from "@/server/payments";
import { PROTOCOL_VERSION } from "@/lib/protocol/types";

export const dynamic = "force-dynamic";

/** Operational health probe for load balancers and uptime monitors. */
export async function GET() {
  const s = getState();
  const chain = getChain().snapshot();
  return NextResponse.json(
    {
      ok: true,
      version: PROTOCOL_VERSION,
      uptimeSeconds: Math.round((Date.now() - chain.startedAt) / 1000),
      chain: { mode: chain.mode, slot: chain.slot, blockHeight: chain.blockHeight, epoch: chain.epoch },
      protocol: {
        commitments: s.commitments.length,
        pools: s.pools.length,
        reservations: s.reservations.length,
        events: s.events.length,
      },
      billing: paymentProviderInfo(),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
