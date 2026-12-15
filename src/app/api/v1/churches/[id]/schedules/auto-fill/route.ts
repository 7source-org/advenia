import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { applyMonthAutoFillSchema } from "@/features/schedules/schemas";
import { applyMonthSchedulesAutoFill } from "@/features/schedules/service";
import { serviceChurchParams } from "@/features/services/schemas";
import { optionalJson } from "@/lib/api/body";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler<{ id: string }>(
    { route: "/api/v1/churches/[id]/schedules/auto-fill" },
    async (request, { actor, params }) => {
        const { id } = serviceChurchParams.parse(params);
        const context = await resolveChurchContext(actor, { id });
        const input = applyMonthAutoFillSchema.parse(await optionalJson(request));
        return NextResponse.json(await applyMonthSchedulesAutoFill(context, input));
    },
);
