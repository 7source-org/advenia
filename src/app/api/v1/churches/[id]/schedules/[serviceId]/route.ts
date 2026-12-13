import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { getUnifiedSchedule } from "@/features/schedules/service";
import { serviceParams } from "@/features/services/schemas";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string; serviceId: string }>(
    { route: "/api/v1/churches/[id]/schedules/[serviceId]" },
    async (_request, { actor, params }) => {
        const { id, serviceId } = serviceParams.parse(params);
        const context = await resolveChurchContext(actor, { id });
        return NextResponse.json(await getUnifiedSchedule(context, serviceId));
    },
);
