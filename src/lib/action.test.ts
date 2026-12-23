import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { runAction } from "./action";
import { ApiError } from "./api/errors";

vi.mock("@/lib/logger", () => ({ getLogger: async () => ({ error: vi.fn() }) }));
const consumeRateLimit = vi.fn();
vi.mock("@/lib/rate-limit", () => ({
    consumeRateLimit: (...args: unknown[]) => consumeRateLimit(...args),
    getClientIp: () => "203.0.113.1",
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ getSession: async () => ({ user: { id: "user-1" } }) }));
// Returns the key itself, so assertions don't depend on a specific language
vi.mock("next-intl/server", () => ({
    getTranslations: async () =>
        Object.assign((key: string) => key, { has: (key: string) => ["codes.DOCUMENT_TAKEN", "codes.TOO_MANY_REQUESTS"].includes(key) }),
}));

describe("runAction", () => {
    it("returns the data on success", async () => {
        expect(await runAction(async () => 42)).toEqual({ ok: true, data: 42 });
    });

    it("turns a ZodError into per-field errors", async () => {
        const result = await runAction(async () => z.object({ name: z.string().min(2, "Name too short") }).parse({ name: "a" }));

        expect(result).toEqual({ ok: false, error: "invalidData", fieldErrors: { name: ["Name too short"] } });
    });

    it("translates the ApiError code when a translation exists", async () => {
        const result = await runAction(async () => {
            throw ApiError.conflict("A document with this number already exists", "DOCUMENT_TAKEN");
        });

        expect(result).toEqual({ ok: false, error: "codes.DOCUMENT_TAKEN", code: "DOCUMENT_TAKEN" });
    });

    it("falls back to the ApiError message", async () => {
        const result = await runAction(async () => {
            throw ApiError.conflict("A document with this number already exists");
        });

        expect(result).toEqual({ ok: false, error: "A document with this number already exists", code: "CONFLICT" });
    });

    it("hides the details of unexpected errors", async () => {
        const result = await runAction(async () => {
            throw new Error("internal detail");
        });

        expect(result).toEqual({ ok: false, error: "internal" });
    });

    it("lets Next redirect/notFound propagate", async () => {
        const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/central;307;" });

        await expect(
            runAction(async () => {
                throw redirect;
            }),
        ).rejects.toBe(redirect);
    });

    it("answers an expired session as a refusal, so the page and what was typed stay", async () => {
        const result = await runAction(async () => {
            throw Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/sign-in;307;" });
        });

        expect(result).toEqual({ ok: false, error: "Authentication required", code: "UNAUTHORIZED" });
    });

    it("limits every action per user, and lets an action use its own limit", async () => {
        await runAction(async () => 1);
        expect(consumeRateLimit).toHaveBeenLastCalledWith("action:all:user:user-1", { points: 60, duration: 60 });

        await runAction(async () => 1, { rateLimit: { points: 5, duration: 60, scope: "export" } });
        expect(consumeRateLimit).toHaveBeenLastCalledWith("action:export:user:user-1", { points: 5, duration: 60 });
    });

    it("returns the translated 429 without running the action when the limit is exceeded", async () => {
        consumeRateLimit.mockRejectedValueOnce(ApiError.tooManyRequests(30));
        const fn = vi.fn();

        expect(await runAction(fn)).toEqual({ ok: false, error: "codes.TOO_MANY_REQUESTS", code: "TOO_MANY_REQUESTS" });
        expect(fn).not.toHaveBeenCalled();
    });
});
