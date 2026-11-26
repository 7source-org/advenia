import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect } from "@playwright/test";

export type ReceivedWebhook = {
    headers: Record<string, string>;
    body: string;
    payload: { type: string; churchId?: string; data: Record<string, unknown> };
};

/**
 * Local HTTP server that plays "the other system" receiving webhooks. The dev server started by Playwright allows
 * local URLs (WEBHOOKS_ALLOW_LOCAL_URLS in playwright.config.ts). `respond` picks the status of each answer.
 */
export async function startWebhookReceiver({ respond = () => 200 }: { respond?: (index: number) => number } = {}) {
    const received: ReceivedWebhook[] = [];
    const server = createServer((request, response) => {
        let body = "";
        request.on("data", (chunk) => (body += chunk));
        request.on("end", () => {
            received.push({ headers: request.headers as Record<string, string>, body, payload: JSON.parse(body) });
            response.writeHead(respond(received.length - 1)).end("ok");
        });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    return {
        url: `http://127.0.0.1:${port}/hooks`,
        received,
        /** Waits for a delivery matching the predicate (deliveries go through the job queue) */
        async waitFor(predicate: (webhook: ReceivedWebhook) => boolean) {
            await expect.poll(() => received.some(predicate), { timeout: 20_000, message: "webhook delivery" }).toBe(true);
            return received.find(predicate)!;
        },
        close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
}
