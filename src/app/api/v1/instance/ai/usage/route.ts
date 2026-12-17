import { NextResponse } from "next/server";
import { usageQuery } from "@/features/assistant/schemas";
import { instanceUsageReport, usageFile, usageFormat } from "@/features/assistant/usage-reports";
import { fileResponse } from "@/lib/api/download";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/instance/ai/usage", sessionOnly: true, idempotency: false }, async (request, { actor }) => {
    const format = usageFormat(request.headers.get("accept"));
    const query = usageQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
    const report = await instanceUsageReport(actor, query, format);
    if (format === "json") return NextResponse.json(report, { headers: { "Cache-Control": "private, no-store" } });
    return fileResponse(await usageFile(actor, report, format));
});
