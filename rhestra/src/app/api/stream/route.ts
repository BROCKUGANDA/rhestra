import { NextRequest } from "next/server";
import { getChain, getState } from "@/server/store";
import type { StreamMessage } from "@/lib/protocol/api";

export const dynamic = "force-dynamic";

/**
 * Server-Sent Events feed: chain ticker plus live protocol events.
 * Clients reconnect automatically when the stream drops.
 */
export async function GET(req: NextRequest) {
  let cleanup: (() => void) | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      let closed = false;
      const send = (msg: StreamMessage) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(msg)}\n\n`));
        } catch {
          closed = true;
        }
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
        cleanup?.();
        try {
          controller.close();
        } catch {
          // already closed
        }
      }, 30 * 60 * 1000);

      cleanup = () => {
        closed = true;
        clearInterval(interval);
        clearTimeout(lifetime);
      };
      // Stop the ticker as soon as the client disconnects instead of
      // enqueueing into a dead stream until the 30-minute lifetime.
      if (req.signal.aborted) cleanup();
      else req.signal.addEventListener("abort", cleanup, { once: true });
    },
    cancel() {
      cleanup?.();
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
