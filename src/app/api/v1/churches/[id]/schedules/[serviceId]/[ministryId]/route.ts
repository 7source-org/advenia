import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type ScheduleKey, saveCoverageSchema, scheduleParams } from "@/features/schedules/schemas";
import { getSchedule, removeSchedule, saveCoverage } from "@/features/schedules/service";
import { optionalJson } from "@/lib/api/body";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = ScheduleKey & { id: string };

const route = "/api/v1/churches/[id]/schedules/[serviceId]/[ministryId]";

export const GET = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    const { id, ...key } = scheduleParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    const schedule = await getSchedule(context, key);
    return NextResponse.json(schedule, { headers: { ETag: etagOf(schedule.updatedAt) } });
});

export const PATCH = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const { id, ...key } = scheduleParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = saveCoverageSchema(t).parse(await optionalJson(request));
    const schedule = await saveCoverage(context, key, input, expectedVersion(request));
    return NextResponse.json(schedule, { headers: { ETag: etagOf(schedule.updatedAt) } });
});

export const DELETE = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const { id, ...key } = scheduleParams.parse(params);
    const context = await resolveChurchContext(actor, { id });
    await removeSchedule(context, key, expectedVersion(request));
    return new NextResponse(null, { status: 204 });
});
