// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const state: { NODE_ENV: "development" | "test" | "production"; METRICS_TOKEN: string | undefined } = {
    NODE_ENV: "production",
    METRICS_TOKEN: undefined,
};

vi.mock("@/lib/env", () => ({ env: state }));

const { GET } = await import("./route");

describe("GET /api/metrics", () => {
    beforeEach(() => {
        state.NODE_ENV = "production";
        state.METRICS_TOKEN = undefined;
    });

    it("refuses unauthenticated requests in production when METRICS_TOKEN is unset", async () => {
        const response = await GET(new Request("http://localhost:3000/api/metrics"));

        expect(response.status).toBe(401);
    });

    it("allows unauthenticated requests outside production when METRICS_TOKEN is unset", async () => {
        state.NODE_ENV = "development";

        const response = await GET(new Request("http://localhost:3000/api/metrics"));

        expect(response.status).toBe(200);
        expect(await response.text()).toContain("process_cpu_seconds_total");
    });

    it("rejects missing or wrong bearer tokens when METRICS_TOKEN is set", async () => {
        state.METRICS_TOKEN = "super-secret-metrics-token";

        expect((await GET(new Request("http://localhost:3000/api/metrics"))).status).toBe(401);
        expect((await GET(new Request("http://localhost:3000/api/metrics", { headers: { authorization: "Bearer wrong" } }))).status).toBe(
            401,
        );
        expect(
            (
                await GET(
                    new Request("http://localhost:3000/api/metrics", {
                        headers: { authorization: "Bearer super-secret-metrics-tokeX" },
                    }),
                )
            ).status,
        ).toBe(401);
    });

    it("serves Prometheus metrics when the bearer token matches", async () => {
        state.METRICS_TOKEN = "super-secret-metrics-token";

        const response = await GET(
            new Request("http://localhost:3000/api/metrics", {
                headers: { authorization: "Bearer super-secret-metrics-token" },
            }),
        );

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toContain("text/plain");
        expect(await response.text()).toContain("process_cpu_seconds_total");
    });
});
