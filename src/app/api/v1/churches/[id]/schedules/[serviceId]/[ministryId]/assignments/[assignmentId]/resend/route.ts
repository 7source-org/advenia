import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type ScheduleKey, scheduleAssignmentParams } from "@/features/schedules/schemas";
import { resendAssignmentNotification } from "@/features/schedules/service";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = ScheduleKey & { id: string; assignmentId: string };

const route = "/api/v1/churches/[id]/schedules/[serviceId]/[ministryId]/assignments/[assignmentId]/resend";

export const POST = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    const { id, assignmentId, ...key } = scheduleAssignmentParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    const schedule = await resendAssignmentNotification(context, key, assignmentId);
    return NextResponse.json(schedule, { headers: { ETag: etagOf(schedule.updatedAt) } });
});
