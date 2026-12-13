import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { reportFormatOf } from "@/features/reports/format";
import { monthSheetsQuery } from "@/features/schedules/schemas";
import { everyMinistrySheets, getMonthlySchedule, monthlyScheduleSheet } from "@/features/schedules/service";
import { serviceChurchParams } from "@/features/services/schemas";
import { fileResponse } from "@/lib/api/download";
import { apiHandler, searchParams } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string }>({ route: "/api/v1/churches/[id]/schedules/monthly" }, async (request, { actor, params }) => {
    const { id } = serviceChurchParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    const { month, ministryId } = monthSheetsQuery.parse(searchParams(request));
    const format = reportFormatOf(request.headers.get("accept"), ministryId ? ["json", "pdf"] : ["pdf"]);
    if (!ministryId) return fileResponse(await everyMinistrySheets(context, month));
    if (format === "pdf") return fileResponse(await monthlyScheduleSheet(context, { month, ministryId }));
    return NextResponse.json(await getMonthlySchedule(context, { month, ministryId }));
});
