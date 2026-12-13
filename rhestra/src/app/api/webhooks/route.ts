import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getState, pushEvent } from "@/server/store";
import { createHmac } from "crypto";
import { logger } from "@/server/logger";

export const dynamic = "force-dynamic";

/**
 * Developer Gateway webhook endpoint.
 *
 * Delivery is real: targets are operator-configured absolute URLs
 * (RHESTRA_WEBHOOK_TARGETS, comma-separated) and POST actually delivers a
 * signed payload over HTTP. There is no pretend delivery: with no targets
 * or no signing secret the endpoint answers 503 and sends nothing.
 *
 * Signature scheme: HMAC-SHA256 over `${timestamp}.${body}`, sent as
 * `X-Rhestra-Signature: t=<timestamp>,v1=<hex>` plus `X-Rhestra-Topic`.
 */

const log = logger("webhooks");

const DELIVERY_TIMEOUT_MS = 5_000;

const bodySchema = z.object({ eventId: z.string().min(1).max(64).optional() });

function webhookSecret(): string | undefined {
  const v = process.env.RHESTRA_WEBHOOK_SECRET?.trim();
  return v || undefined;
}

/** Operator-configured targets; malformed entries are ignored (and logged). */
function webhookTargets(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env.RHESTRA_WEBHOOK_TARGETS ?? "";
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const candidate = part.trim();
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("unsupported protocol");
      out.push(url.toString());
    } catch {
      log.warn("ignoring malformed webhook target", { target: candidate.slice(0, 120) });
    }
  }
  return out;
}

export async function GET() {
  const s = getState();
  const targets = webhookTargets();
  return NextResponse.json({
    subscriptions: targets.map((target, i) => ({
      id: `wh-${i + 1}`,
      topic: "*",
      target,
      status: "active",
    })),
    recentTopics: [...new Set(s.events.map((e) => e.type))].slice(0, 12),
    signatureScheme: "HMAC-SHA256 over timestamp + body, header X-Rhestra-Signature",
    latestEventId: s.events[0]?.id ?? null,
    configured: targets.length > 0 && Boolean(webhookSecret()),
  });
}

export async function POST(req: NextRequest) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_body", message: "Send { eventId? } with a bounded string id." }, { status: 400 });
  }
  const targets = webhookTargets();
  if (targets.length === 0) {
    return NextResponse.json(
      {
        error: "webhook_not_configured",
        message: "No webhook targets are configured on this server (set RHESTRA_WEBHOOK_TARGETS). Nothing was sent.",
      },
      { status: 503 }
    );
  }
  const secret = webhookSecret();
  if (!secret) {
    return NextResponse.json(
      {
        error: "webhook_secret_not_configured",
        message: "RHESTRA_WEBHOOK_SECRET is required to sign deliveries. Nothing was sent.",
      },
      { status: 503 }
    );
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
  const body = JSON.stringify(payload);
  const timestamp = Date.now().toString();
  const signature = createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");
  const headers = {
    "Content-Type": "application/json",
    "X-Rhestra-Signature": `t=${timestamp},v1=${signature}`,
    "X-Rhestra-Topic": event.type,
  };

  const deliveries = await Promise.all(
    targets.map(async (target) => {
      try {
        const res = await fetch(target, {
          method: "POST",
          headers,
          body,
          signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
        });
        return { target, ok: res.ok, status: res.status };
      } catch (err) {
        return {
          target,
          ok: false,
          status: null,
          error: err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160),
        };
      }
    })
  );

  const delivered = deliveries.filter((d) => d.ok).length;
  pushEvent({
    at: Date.now(),
    type: "webhook.delivered",
    summary: `Webhook ${event.id} (${event.type}) delivered to ${delivered}/${deliveries.length} endpoint(s).`,
    severity: delivered === deliveries.length ? "info" : "attention",
  });
  return NextResponse.json({
    ok: true,
    payload,
    headers,
    deliveries,
    note:
      delivered === deliveries.length
        ? `Delivered to all ${deliveries.length} configured endpoint(s).`
        : `Delivered to ${delivered}/${deliveries.length} endpoint(s); see deliveries for per-target errors.`,
  });
}
