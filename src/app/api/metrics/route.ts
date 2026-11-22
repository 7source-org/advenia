import { env } from "@/lib/env";
import { metrics } from "@/lib/metrics";

export const dynamic = "force-dynamic";

// Prometheus scrape endpoint. When METRICS_TOKEN is set, requires `Authorization: Bearer <token>`.
export async function GET(request: Request) {
    if (env.METRICS_TOKEN && request.headers.get("authorization") !== `Bearer ${env.METRICS_TOKEN}`) {
        return new Response("Unauthorized", { status: 401 });
    }
    return new Response(await metrics.registry.metrics(), {
        headers: { "Content-Type": metrics.registry.contentType },
    });
}
