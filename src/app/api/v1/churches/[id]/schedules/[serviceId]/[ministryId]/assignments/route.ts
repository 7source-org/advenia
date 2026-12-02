import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type ScheduleKey, addAssignmentSchema, scheduleParams } from "@/features/schedules/schemas";
import { addAssignment } from "@/features/schedules/service";
import { optionalJson } from "@/lib/api/body";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler<ScheduleKey & { id: string }>(
    { route: "/api/v1/churches/[id]/schedules/[serviceId]/[ministryId]/assignments" },
    async (request, { actor, params }) => {
        const { id, ...key } = scheduleParams.parse(params);
        const context = await resolveChurchContext(actor, { id });
        const t = await getTranslations({ locale: "en", namespace: "Validation" });
        const input = addAssignmentSchema(t).parse(await optionalJson(request));
        const schedule = await addAssignment(context, key, input, expectedVersion(request));
        return NextResponse.json(schedule, { status: 201, headers: { ETag: etagOf(schedule.updatedAt) } });
    },
);
