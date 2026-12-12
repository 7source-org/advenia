import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { reportParamsOf, schedulesQuery } from "@/features/reports/schemas";
import { reportFormat, schedulesFile, schedulesReport } from "@/features/reports/service";
import { fileResponse } from "@/lib/api/download";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string }>({ route: "/api/v1/churches/[id]/reports/schedules" }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const format = reportFormat(context, request.headers.get("accept"));
    const query = schedulesQuery.parse(reportParamsOf(new URL(request.url).searchParams));
    const report = await schedulesReport(context, query, format);
    if (format === "json") return NextResponse.json(report, { headers: { "Cache-Control": "private, no-store" } });
    return fileResponse(await schedulesFile(context, report, format));
});
