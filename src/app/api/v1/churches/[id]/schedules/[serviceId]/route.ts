import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { reportFormatOf } from "@/features/reports/format";
import { getUnifiedSchedule, unifiedScheduleSheet } from "@/features/schedules/service";
import { serviceParams } from "@/features/services/schemas";
import { fileResponse } from "@/lib/api/download";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string; serviceId: string }>(
    { route: "/api/v1/churches/[id]/schedules/[serviceId]" },
    async (request, { actor, params }) => {
        const { id, serviceId } = serviceParams.parse(params);
        const context = await resolveChurchContext(actor, { id });
        const format = reportFormatOf(request.headers.get("accept"), ["json", "pdf"]);
        if (format === "pdf") return fileResponse(await unifiedScheduleSheet(context, serviceId));
        return NextResponse.json(await getUnifiedSchedule(context, serviceId));
    },
);
