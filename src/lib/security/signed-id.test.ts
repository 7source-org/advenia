import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { BETTER_AUTH_SECRET: "a-test-secret-of-at-least-32-characters" } }));
const { signedIds } = await import("./signed-id");

describe("signedIds", () => {
    const links = signedIds("advenia:test:v1");

    it("proves the id it signed", () => {
        expect(links.idOf(links.tokenOf("abc-123"))).toBe("abc-123");
    });

    it("refuses an altered, malformed or other purpose's token", () => {
        const token = links.tokenOf("abc-123");
        expect(links.idOf(token.replace("abc-123", "abc-124"))).toBeNull();
        expect(links.idOf(`${token}.extra`)).toBeNull();
        expect(links.idOf("abc-123")).toBeNull();
        expect(links.idOf(`abc.${"x".repeat(200)}`)).toBeNull();
        expect(signedIds("advenia:other:v1").idOf(token)).toBeNull();
    });
});
