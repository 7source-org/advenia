import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type ScheduleKey, scheduleParams } from "@/features/schedules/schemas";
import { publishSchedule } from "@/features/schedules/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = ScheduleKey & { id: string };

const route = "/api/v1/churches/[id]/schedules/[serviceId]/[ministryId]/publish";

export const POST = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const { id, ...key } = scheduleParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    const schedule = await publishSchedule(context, key, expectedVersion(request));
    return NextResponse.json(schedule, { headers: { ETag: etagOf(schedule.updatedAt) } });
});
