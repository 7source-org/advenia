import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { scheduleParams, singleAutoFillPreviewQuery } from "@/features/schedules/schemas";
import { previewSingleScheduleAutoFill } from "@/features/schedules/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string; serviceId: string; ministryId: string }>(
    { route: "/api/v1/churches/[id]/schedules/[serviceId]/[ministryId]/auto-fill-preview" },
    async (request, { actor, params }) => {
        const { id, serviceId, ministryId } = scheduleParams.parse(params);
        const context = await resolveChurchContext(actor, { id });
        const query = singleAutoFillPreviewQuery.parse(searchParams(request));
        return NextResponse.json(await previewSingleScheduleAutoFill(context, { serviceId, ministryId }, query));
    },
);
