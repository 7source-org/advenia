import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { SHUTDOWN_DRAIN_SECONDS: 0, NEXT_MANUAL_SIG_HANDLE: false } }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));

const { isShuttingDown, onShutdown, shutdown } = await import("./shutdown");

describe("graceful shutdown", () => {
    it("reports not ready, runs every step in order even if one fails, then exits", async () => {
        const steps: string[] = [];
        onShutdown("jobs", async () => void steps.push("jobs"));
        onShutdown("broken", async () => {
            throw new Error("boom");
        });
        onShutdown("database", async () => void steps.push("database"));
        const exit = vi.fn();

        expect(isShuttingDown()).toBe(false);
        await shutdown("SIGTERM", exit);

        expect(isShuttingDown()).toBe(true);
        expect(steps).toEqual(["jobs", "database"]);
        expect(exit).toHaveBeenCalledWith(1);

        // A second signal doesn't run the steps again
        await shutdown("SIGTERM", exit);
        expect(exit).toHaveBeenCalledTimes(1);
    });
});
