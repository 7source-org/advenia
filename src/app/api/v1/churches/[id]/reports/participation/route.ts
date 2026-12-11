import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { reportFormatOf } from "@/features/reports/format";
import { REPORT_FORMATS, participationQuery, reportParamsOf } from "@/features/reports/schemas";
import { participationFile, participationReport } from "@/features/reports/service";
import { fileResponse } from "@/lib/api/download";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string }>(
    { route: "/api/v1/churches/[id]/reports/participation" },
    async (request, { actor, params }) => {
        const format = reportFormatOf(request.headers.get("accept"), REPORT_FORMATS);
        const context = await resolveChurchContext(actor, { id: params.id });
        const query = participationQuery.parse(reportParamsOf(new URL(request.url).searchParams));
        const report = await participationReport(context, query, format);
        if (format === "json") return NextResponse.json(report, { headers: { "Cache-Control": "private, no-store" } });
        return fileResponse(await participationFile(context, report, format));
    },
);
