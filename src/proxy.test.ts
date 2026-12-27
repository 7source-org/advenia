// @vitest-environment node
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({
    apiDocsEnabled: false,
    env: { NODE_ENV: "production", NEXT_PUBLIC_APP_URL: "https://church.example.org", API_CORS_ORIGINS: [] },
}));
const { config, proxy } = await import("./proxy");

/** The security headers, the request's id and the language of a link page depend on it. */
const passes = (url: string) => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });

describe("what goes through the proxy", () => {
    // An HMAC ends the token after a dot; one in two has no `-`, and looked like the extension of a file
    const signed = "01a2af09-197c-77d8-9de2-f9a7fa1bc6f0.Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4Zm9vYmFyYmE";

    it.each([
        `/respond/${signed}`,
        `/consent/${signed}`,
        `/whatsapp-action/${signed}`,
        `/api/v1/response-links/${signed}`,
        "/api/v1/users/john.doe",
        "/church.v2/privacy",
        "/sign-in",
    ])("%s does", (url) => expect(passes(url)).toBe(true));

    it.each(["/icon.svg", "/site.webmanifest", "/_next/static/chunk.js", "/robots.txt", "/api/v1/uploads"])("%s does not", (url) =>
        expect(passes(url)).toBe(false),
    );
});

describe("runtime security headers", () => {
    it("emits Strict-Transport-Security when NEXT_PUBLIC_APP_URL uses https", () => {
        const response = proxy(new NextRequest("https://church.example.org/sign-in"));

        expect(response.headers.get("strict-transport-security")).toBe("max-age=63072000; includeSubDomains");
        expect(response.headers.get("content-security-policy")).toContain("upgrade-insecure-requests");
    });
});
