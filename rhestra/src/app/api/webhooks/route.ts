import { NextRequest, NextResponse } from "next/server";
import { getChain, getState, pushEvent } from "@/server/store";
import { createHmac } from "crypto";

export const dynamic = "force-dynamic";

/**
 * Developer Gateway webhook endpoint.
 * POST issues a signed example webhook payload for a recent protocol event;
 * GET returns the delivery history and subscription configuration shape.
 */

const WEBHOOK_SECRET = "rhestra_demo_webhook_secret_do_not_use_in_production";

export async function GET() {
  const s = getState();
  return NextResponse.json({
    subscriptions: [
      { id: "wh-settlements", topic: "settlement.executed", target: "https://your-service.example/api/rhestra", status: "active" },
      { id: "wh-funding", topic: "funding.completed", target: "https://your-service.example/api/rhestra", status: "active" },
      { id: "wh-risk", topic: "maturity.default", target: "https://risk-service.example/hooks", status: "active" },
    ],
    recentTopics: [...new Set(s.events.map((e) => e.type))].slice(0, 12),
    signatureScheme: "HMAC-SHA256 over timestamp + body, header X-Rhestra-Signature",
    latestEventId: s.events[0]?.id ?? null,
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const s = getState();
  const eventId = String(body.eventId ?? s.events[0]?.id ?? "");
  const event = s.events.find((e) => e.id === eventId);
  if (!event) {
    return NextResponse.json({ error: "not_found", message: "Event not found." }, { status: 404 });
  }
  const payload = {
    id: `whk_${event.id}`,
    topic: event.type,
    createdAt: new Date(event.at).toISOString(),
    data: {
      commitmentId: event.commitmentId,
      summary: event.summary,
      severity: event.severity,
      actor: event.actor,
    },
  };
  const timestamp = Date.now().toString();
  const signature = createHmac("sha256", WEBHOOK_SECRET)
    .update(`${timestamp}.${JSON.stringify(payload)}`)
    .digest("hex");
  pushEvent({
    at: Date.now(),
    type: "webhook.test_fired",
    summary: `Test webhook fired for ${event.id} (${event.type}).`,
    severity: "info",
  });
  return NextResponse.json({
    ok: true,
    payload,
    headers: {
      "X-Rhestra-Signature": `t=${timestamp},v1=${signature}`,
      "X-Rhestra-Topic": event.type,
    },
    note: "Delivery simulated locally. Swap the DeliveryProvider adapter for real outbound webhooks.",
  });
}
