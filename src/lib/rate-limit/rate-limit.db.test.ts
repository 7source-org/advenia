import { afterEach, describe, expect, it, vi } from "vitest";
import { consumeRateLimit } from ".";

const LIMIT = { points: 5, duration: 60 * 60 };

afterEach(() => {
    vi.useRealTimers();
});

describe("consumeRateLimit", () => {
    it("lets through exactly its points, however many calls arrive at once", async () => {
        const calls = await Promise.allSettled(Array.from({ length: 12 }, () => consumeRateLimit("together", LIMIT)));

        expect(calls.filter(({ status }) => status === "fulfilled")).toHaveLength(5);
        const refused = calls.flatMap((call) => (call.status === "rejected" ? [(call.reason as { status?: number }).status] : []));
        expect(refused).toEqual(Array.from({ length: 7 }, () => 429));
    });

    it("counts each key on its own, and starts again once the window is over", async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2028-06-01T12:00:00Z") });
        for (let call = 0; call < 5; call++) await consumeRateLimit("one", LIMIT);
        await consumeRateLimit("another", LIMIT);

        vi.setSystemTime(new Date("2028-06-01T12:59:59Z"));
        await expect(consumeRateLimit("one", LIMIT)).rejects.toMatchObject({ status: 429 });
        vi.setSystemTime(new Date("2028-06-01T13:00:00Z"));
        await consumeRateLimit("one", LIMIT);
    });
});
