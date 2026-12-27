import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { metrics } from "@/lib/metrics";

export const dynamic = "force-dynamic";

function matchesToken(authorization: string | null, token: string): boolean {
    const expected = Buffer.from(`Bearer ${token}`);
    const received = Buffer.from(authorization ?? "");
    return expected.length === received.length && timingSafeEqual(expected, received);
}

// Prometheus scrape endpoint. In production, fails closed unless METRICS_TOKEN is set;
// whenever METRICS_TOKEN is set, requires `Authorization: Bearer <token>` in constant time.
export async function GET(request: Request) {
    if (env.METRICS_TOKEN) {
        if (!matchesToken(request.headers.get("authorization"), env.METRICS_TOKEN)) {
            return new Response("Unauthorized", { status: 401 });
        }
    } else if (env.NODE_ENV === "production") {
        return new Response("Unauthorized", { status: 401 });
    }
    return new Response(await metrics.registry.metrics(), {
        headers: { "Content-Type": metrics.registry.contentType },
    });
}
