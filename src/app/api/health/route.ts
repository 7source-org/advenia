import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Liveness: the process is up. It doesn't check dependencies — if the database goes down,
// restarting the pod won't help (that's the job of /api/health/ready).
export function GET() {
    return NextResponse.json({ status: "ok" });
}
