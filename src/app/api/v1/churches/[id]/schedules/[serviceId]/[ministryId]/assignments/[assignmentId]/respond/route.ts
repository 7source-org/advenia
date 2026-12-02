import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type ScheduleKey, respondToAssignmentSchema, scheduleAssignmentParams } from "@/features/schedules/schemas";
import { respondToAssignment } from "@/features/schedules/service";
import { optionalJson } from "@/lib/api/body";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = ScheduleKey & { id: string; assignmentId: string };

const route = "/api/v1/churches/[id]/schedules/[serviceId]/[ministryId]/assignments/[assignmentId]/respond";

export const POST = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const { id, assignmentId, ...key } = scheduleAssignmentParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    const input = respondToAssignmentSchema.parse(await optionalJson(request));
    const schedule = await respondToAssignment(context, key, assignmentId, input);
    return NextResponse.json(schedule, { headers: { ETag: etagOf(schedule.updatedAt) } });
});
