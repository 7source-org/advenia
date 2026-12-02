import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { publishMonthSchema } from "@/features/schedules/schemas";
import { publishMonthSchedules } from "@/features/schedules/service";
import { serviceChurchParams } from "@/features/services/schemas";
import { optionalJson } from "@/lib/api/body";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler<{ id: string }>(
    { route: "/api/v1/churches/[id]/schedules/publish-month" },
    async (request, { actor, params }) => {
        const { id } = serviceChurchParams.parse(params);
        const context = await resolveChurchContext(actor, { id });
        const input = publishMonthSchema().parse(await optionalJson(request));
        return NextResponse.json(await publishMonthSchedules(context, input));
    },
);
