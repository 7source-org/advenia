import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { monthAutoFillPreviewQuery } from "@/features/schedules/schemas";
import { previewMonthSchedulesAutoFill } from "@/features/schedules/service";
import { serviceChurchParams } from "@/features/services/schemas";
import { apiHandler, searchParams } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string }>(
    { route: "/api/v1/churches/[id]/schedules/auto-fill-preview" },
    async (request, { actor, params }) => {
        const { id } = serviceChurchParams.parse(params);
        const context = await resolveChurchContext(actor, { id });
        const query = monthAutoFillPreviewQuery.parse(searchParams(request));
        return NextResponse.json(await previewMonthSchedulesAutoFill(context, query));
    },
);
