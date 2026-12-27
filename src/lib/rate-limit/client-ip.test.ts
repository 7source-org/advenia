// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

const envState = {
    TRUSTED_PROXY_HOPS: 1,
    RATE_LIMIT_ENABLED: true,
};

vi.mock("@/lib/env", () => ({ env: envState }));
vi.mock("@/lib/db", () => ({ db: {} }));

const { getClientIp } = await import("./index");

describe("getClientIp", () => {
    it("ignores spoofed leftmost X-Forwarded-For entries when behind one trusted proxy", () => {
        envState.TRUSTED_PROXY_HOPS = 1;
        const request = new Request("http://localhost:3000/api/v1/instance", {
            headers: { "x-forwarded-for": "198.51.100.9, 203.0.113.42" },
        });

        expect(getClientIp(request)).toBe("203.0.113.42");
    });

    it("walks back by TRUSTED_PROXY_HOPS from the right side of X-Forwarded-For", () => {
        envState.TRUSTED_PROXY_HOPS = 2;
        const request = new Request("http://localhost:3000/api/v1/instance", {
            headers: { "x-forwarded-for": "198.51.100.9, 203.0.113.42, 10.0.0.5" },
        });

        expect(getClientIp(request)).toBe("203.0.113.42");
    });

    it("ignores X-Forwarded-For when TRUSTED_PROXY_HOPS is 0", () => {
        envState.TRUSTED_PROXY_HOPS = 0;
        const request = new Request("http://localhost:3000/api/v1/instance", {
            headers: { "x-forwarded-for": "198.51.100.9", "x-real-ip": "203.0.113.7" },
        });

        expect(getClientIp(request)).toBe("203.0.113.7");
    });

    it("falls back to x-real-ip and unknown when headers are absent", () => {
        envState.TRUSTED_PROXY_HOPS = 1;
        expect(getClientIp(new Request("http://localhost:3000/api/v1/instance"))).toBe("unknown");
        expect(
            getClientIp(
                new Request("http://localhost:3000/api/v1/instance", {
                    headers: { "x-real-ip": "203.0.113.8" },
                }),
            ),
        ).toBe("203.0.113.8");
    });
});
