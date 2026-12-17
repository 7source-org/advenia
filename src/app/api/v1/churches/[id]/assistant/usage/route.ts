import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { usageQuery } from "@/features/assistant/schemas";
import { churchUsageReport, usageFile, usageFormat } from "@/features/assistant/usage-reports";
import { fileResponse } from "@/lib/api/download";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string }>(
    { route: "/api/v1/churches/[id]/assistant/usage", sessionOnly: true, idempotency: false },
    async (request, { actor, params }) => {
        const context = await resolveChurchContext(actor, { id: params.id });
        const format = usageFormat(request.headers.get("accept"));
        const query = usageQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
        const report = await churchUsageReport(context, query, format);
        if (format === "json") return NextResponse.json(report, { headers: { "Cache-Control": "private, no-store" } });
        return fileResponse(await usageFile(actor, report, format, context.church));
    },
);
