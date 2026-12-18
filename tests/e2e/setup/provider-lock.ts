import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "@playwright/test";

// Several specs change the same Instance settings. A listening socket is released even if Playwright kills a worker.
export function reserveProvider(provider: "meta" | "evolution") {
    const lock = createServer();

    test.beforeAll(async () => {
        const port = provider === "meta" ? 4596 : 4597;
        for (;;) {
            try {
                lock.listen(port, "127.0.0.1");
                await once(lock, "listening");
                return;
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
                await wait(250);
            }
        }
    });

    test.afterAll(() => {
        lock.close();
    });
}
