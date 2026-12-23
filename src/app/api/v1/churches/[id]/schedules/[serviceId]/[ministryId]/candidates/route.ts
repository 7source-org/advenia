import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type ScheduleKey, scheduleCandidatesQuery, scheduleParams } from "@/features/schedules/schemas";
import { listScheduleCandidates } from "@/features/schedules/service";
import { apiHandler, peopleListParams } from "@/lib/api/handler";

export const GET = apiHandler<ScheduleKey & { id: string }>(
    { route: "/api/v1/churches/[id]/schedules/[serviceId]/[ministryId]/candidates" },
    async (request, { actor, params }) => {
        const { id, ...key } = scheduleParams.parse(params);
        const context = await resolveChurchContext(actor, { id });
        return NextResponse.json(await listScheduleCandidates(context, key, scheduleCandidatesQuery.parse(peopleListParams(request))));
    },
);
