import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type ScheduleKey, moveAssignmentSchema, scheduleAssignmentParams } from "@/features/schedules/schemas";
import { moveAssignment, removeAssignment } from "@/features/schedules/service";
import { optionalJson } from "@/lib/api/body";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = ScheduleKey & { id: string; assignmentId: string };
const route = "/api/v1/churches/[id]/schedules/[serviceId]/[ministryId]/assignments/[assignmentId]";

export const PATCH = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const { id, assignmentId, ...key } = scheduleAssignmentParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = moveAssignmentSchema(t).parse(await optionalJson(request));
    const schedule = await moveAssignment(context, key, assignmentId, input, expectedVersion(request));
    return NextResponse.json(schedule, { headers: { ETag: etagOf(schedule.updatedAt) } });
});

export const DELETE = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const { id, assignmentId, ...key } = scheduleAssignmentParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    await removeAssignment(context, key, assignmentId, expectedVersion(request));
    return new NextResponse(null, { status: 204 });
});
