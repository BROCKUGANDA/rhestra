import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getState, pushEvent } from "@/server/store";
import { createHmac } from "crypto";

export const dynamic = "force-dynamic";

/**
 * Developer Gateway webhook endpoint.
 * POST issues a signed example webhook payload for a recent protocol event;
 * GET returns the delivery history and subscription configuration shape.
 */

// Demo signing secret for the simulated delivery path. Override with
// RHESTRA_WEBHOOK_SECRET in any non-local environment.
const WEBHOOK_SECRET = process.env.RHESTRA_WEBHOOK_SECRET ?? "rhestra_demo_webhook_secret_do_not_use_in_production";

const bodySchema = z.object({ eventId: z.string().min(1).max(64).optional() });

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
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_body", message: "Send { eventId? } with a bounded string id." }, { status: 400 });
  }
  const s = getState();
  const eventId = parsed.data.eventId ?? s.events[0]?.id ?? "";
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
