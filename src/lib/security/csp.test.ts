import { describe, expect, it } from "vitest";
import { contentSecurityPolicy } from "./csp";

describe("content security policy", () => {
    it("only lets the browser talk to the app itself", () => {
        const csp = contentSecurityPolicy({ dev: false, https: true });

        expect(csp).toContain("connect-src 'self';");
        expect(csp).toContain("worker-src 'self';");
        expect(csp).toContain("frame-ancestors 'none'");
        expect(csp).toContain("upgrade-insecure-requests");
        expect(csp).not.toContain("unsafe-eval");
    });

    it("allows eval only in development (React dev tools and Fast Refresh need it)", () => {
        expect(contentSecurityPolicy({ dev: true, https: false })).toContain("'unsafe-eval'");
    });
});
