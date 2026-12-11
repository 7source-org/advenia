import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { participationQuery, reportParamsOf } from "@/features/reports/schemas";
import { participationFile, participationReport, reportFormat } from "@/features/reports/service";
import { fileResponse } from "@/lib/api/download";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string }>(
    { route: "/api/v1/churches/[id]/reports/participation" },
    async (request, { actor, params }) => {
        const context = await resolveChurchContext(actor, { id: params.id });
        const format = reportFormat(context, request.headers.get("accept"));
        const query = participationQuery.parse(reportParamsOf(new URL(request.url).searchParams));
        const report = await participationReport(context, query, format);
        if (format === "json") return NextResponse.json(report, { headers: { "Cache-Control": "private, no-store" } });
        return fileResponse(await participationFile(context, report, format));
    },
);
