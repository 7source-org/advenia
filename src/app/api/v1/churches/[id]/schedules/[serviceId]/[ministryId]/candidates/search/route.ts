import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type ScheduleKey, scheduleCandidatesQuery, scheduleParams } from "@/features/schedules/schemas";
import { listScheduleCandidates } from "@/features/schedules/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler } from "@/lib/api/handler";

const route = "/api/v1/churches/[id]/schedules/[serviceId]/[ministryId]/candidates/search";

export const POST = apiHandler<ScheduleKey & { id: string }>(
    { route, scope: "read", idempotency: false },
    async (request, { actor, params }) => {
        const { id, ...key } = scheduleParams.parse(params);
        const context = await resolveChurchContext(actor, { id });
        return NextResponse.json(await listScheduleCandidates(context, key, scheduleCandidatesQuery.parse(await optionalJson(request))));
    },
);
