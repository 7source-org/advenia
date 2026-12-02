import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { monthPublishPreviewQuery } from "@/features/schedules/schemas";
import { previewMonthlyPublication } from "@/features/schedules/service";
import { serviceChurchParams } from "@/features/services/schemas";
import { apiHandler, searchParams } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string }>(
    { route: "/api/v1/churches/[id]/schedules/publish-preview" },
    async (request, { actor, params }) => {
        const { id } = serviceChurchParams.parse(params);
        const context = await resolveChurchContext(actor, { id });
        return NextResponse.json(await previewMonthlyPublication(context, monthPublishPreviewQuery.parse(searchParams(request))));
    },
);
