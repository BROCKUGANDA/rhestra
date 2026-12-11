import { getChain, getState } from "@/server/store";
import type { StreamMessage } from "@/lib/protocol/api";

export const dynamic = "force-dynamic";

/**
 * Server-Sent Events feed: chain ticker plus live protocol events.
 * Clients reconnect automatically when the stream drops.
 */
export async function GET() {
  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      const send = (msg: StreamMessage) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(msg)}\n\n`));
      };
      // Only events emitted after this client connects are forwarded.
      // Replaying the backlog would spam every new tab with old toasts.
      const events = getState().events;
      let lastEventId = events[0]?.id ?? "";
      // Initial snapshot
      send({ kind: "tick", chain: getChain().snapshot() });

      const interval = setInterval(() => {
        try {
          const current = getState().events;
          if (current.length > 0 && current[0].id !== lastEventId) {
            const fresh = [];
            for (const ev of current) {
              if (ev.id === lastEventId) break;
              fresh.push(ev);
            }
            lastEventId = current[0].id;
            for (const ev of fresh.reverse().slice(0, 5)) {
              send({ kind: "event", event: ev });
            }
          }
          send({ kind: "tick", chain: getChain().snapshot() });
        } catch {
          // keep the stream alive on transient store races
        }
      }, 2000);

      // Close cleanly after 30 minutes; the client EventSource reconnects.
      const lifetime = setTimeout(() => {
        clearInterval(interval);
        try {
          controller.close();
        } catch {
          // already closed
        }
      }, 30 * 60 * 1000);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
