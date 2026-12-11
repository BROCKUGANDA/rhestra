import { NextResponse } from "next/server";
import { getChain, getState } from "@/server/store";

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
  });
}
