import { resolveChurchContext } from "@/features/churches/service";
import { reportFormatOf } from "@/features/reports/format";
import { unifiedSheetsQuery } from "@/features/schedules/schemas";
import { unifiedScheduleSheets } from "@/features/schedules/service";
import { serviceChurchParams } from "@/features/services/schemas";
import { fileResponse } from "@/lib/api/download";
import { apiHandler, searchParams } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string }>({ route: "/api/v1/churches/[id]/schedules/unified" }, async (request, { actor, params }) => {
    const { id } = serviceChurchParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    const { month } = unifiedSheetsQuery.parse(searchParams(request));
    reportFormatOf(request.headers.get("accept"), ["pdf"]);
    return fileResponse(await unifiedScheduleSheets(context, month));
});
