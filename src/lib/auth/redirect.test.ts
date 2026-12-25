import { describe, expect, it } from "vitest";
import { safeCallbackUrl, withCallbackUrl } from "./redirect";

describe("safeCallbackUrl", () => {
    it.each(["/users?page=2", "/central/people?person=1&tab=privacy#notes", "/search?next=https://evil.example"])("keeps %s", (value) => {
        expect(safeCallbackUrl(value)).toBe(value);
    });

    it.each([
        "https://evil.example",
        "javascript:alert(1)",
        "evil.example",
        "//evil.example",
        "\\\\evil.example",
        "/\\evil.example",
        // Browsers drop tabs and line breaks from an address, then read what is left
        "/\t/evil.example",
        "/\n/evil.example",
        "/\r\\evil.example",
        "\t//evil.example",
        // Dot segments that resolve to two slashes
        "/.//evil.example",
        "/a/..//evil.example",
        "",
        null,
        undefined,
        // The parameter sent twice reaches a page as a list
        ["/users", "//evil.example"],
    ])("rejects %j", (value) => {
        expect(safeCallbackUrl(value)).toBe("/");
    });
});

describe("withCallbackUrl", () => {
    it("carries the destination, encoded, and leaves Home out", () => {
        expect(withCallbackUrl("/sign-in", "/users?page=2&sort=name")).toBe("/sign-in?callbackUrl=%2Fusers%3Fpage%3D2%26sort%3Dname");
        expect(withCallbackUrl("/sign-in", "/")).toBe("/sign-in");
        expect(withCallbackUrl("/sign-in", "/", { error: "TOKEN_EXPIRED" })).toBe("/sign-in?error=TOKEN_EXPIRED");
    });
});
