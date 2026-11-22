import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";
import { isShuttingDown } from "@/lib/shutdown";
import { checkStorage } from "@/lib/storage";

export const dynamic = "force-dynamic";

async function check(name: string, fn: () => Promise<unknown>) {
    try {
        await fn();
        return [name, "ok"] as const;
    } catch (error) {
        logger.warn({ err: error, check: name }, "healthcheck failed");
        return [name, "error"] as const;
    }
}

// Readiness: the pod only receives traffic when its dependencies respond.
export async function GET() {
    // Terminating: tell the load balancer to stop sending traffic while requests in flight finish
    if (isShuttingDown()) return NextResponse.json({ status: "shutting-down" }, { status: 503 });
    const checks = Object.fromEntries(await Promise.all([check("database", () => db.$queryRaw`SELECT 1`), check("storage", checkStorage)]));
    const ready = Object.values(checks).every((status) => status === "ok");

    return NextResponse.json({ status: ready ? "ok" : "error", checks }, { status: ready ? 200 : 503 });
}
