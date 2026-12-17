import { toErrorResponse } from "@/lib/api/errors";
import { getLogger } from "@/lib/logger";

/**
 * Answers with Server-Sent Events from a service's event generator. Events are pulled until `ready` says the first one
 * worth showing arrived: anything that fails before it answers as an ordinary error (status and code), so a client
 * never sees a stream that had nothing to say. A failure after it arrives as an `error` event; a client that leaves
 * ends the generator, which ends its work.
 */
export async function eventStream<E extends { type: string }>(events: AsyncGenerator<E>, ready: (event: E) => boolean) {
    const buffered: E[] = [];
    for (;;) {
        const next = await events.next();
        if (next.done) break;
        buffered.push(next.value);
        if (ready(next.value)) break;
    }
    const encoder = new TextEncoder();
    const frame = (event: { type: string }) => encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    const body = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const event of buffered) controller.enqueue(frame(event));
        },
        async pull(controller) {
            try {
                const next = await events.next();
                if (next.done) controller.close();
                else controller.enqueue(frame(next.value));
            } catch (error) {
                const response = toErrorResponse(error);
                if (response.status >= 500) (await getLogger()).error({ err: error }, "event stream failed");
                controller.enqueue(frame({ type: "error", ...(await response.json()) }));
                controller.close();
            }
        },
        async cancel() {
            await events.return(undefined);
        },
    });
    return new Response(body, {
        headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            // no-transform keeps compression from holding events back
            "Cache-Control": "no-store, no-transform",
            "X-Accel-Buffering": "no",
        },
    });
}
