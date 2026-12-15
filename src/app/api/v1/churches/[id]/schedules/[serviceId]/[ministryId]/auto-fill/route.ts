import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { applySingleAutoFillSchema, scheduleParams } from "@/features/schedules/schemas";
import { applySingleScheduleAutoFill } from "@/features/schedules/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler<{ id: string; serviceId: string; ministryId: string }>(
    { route: "/api/v1/churches/[id]/schedules/[serviceId]/[ministryId]/auto-fill" },
    async (request, { actor, params }) => {
        const { id, serviceId, ministryId } = scheduleParams.parse(params);
        const context = await resolveChurchContext(actor, { id });
        const input = applySingleAutoFillSchema.parse(await optionalJson(request));
        return NextResponse.json(await applySingleScheduleAutoFill(context, { serviceId, ministryId }, input));
    },
);
