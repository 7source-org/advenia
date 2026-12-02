"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import {
    type AddAssignmentInput,
    type MoveAssignmentInput,
    type SaveCoverageInput,
    type ScheduleKey,
    addAssignmentSchema,
    moveAssignmentSchema,
    saveCoverageSchema,
    scheduleAssignmentParams,
    scheduleCandidatesQuery,
    scheduleParams,
} from "@/features/schedules/schemas";
import {
    addAssignment,
    discardDraft,
    listScheduleCandidates,
    moveAssignment,
    publishSchedule,
    removeAssignment,
    saveCoverage,
} from "@/features/schedules/service";
import { runAction } from "@/lib/action";
import { recordVersionSchema } from "@/lib/api/concurrency";
import { requireActor } from "@/lib/auth";

function refreshSchedule(slug: string, { serviceId, ministryId }: ScheduleKey) {
    const href = `/${slug}/schedules`;
    revalidatePath(href);
    revalidatePath(`${href}/${serviceId}/${ministryId}`);
}

export async function saveCoverageAction(churchId: string, key: ScheduleKey, input: SaveCoverageInput, version: string) {
    return runAction(async () => {
        const { id, ...schedule } = scheduleParams.parse({ id: churchId, ...key });
        const context = await resolveChurchContext(await requireActor(), { id });
        const changes = saveCoverageSchema(await getTranslations("Validation")).parse(input);
        await saveCoverage(context, schedule, changes, recordVersionSchema.parse(version));
        refreshSchedule(context.church.slug, schedule);
    });
}

export async function searchSchedulePeopleAction(churchId: string, key: ScheduleKey, search: string, page: number) {
    return runAction(async () => {
        const { id, ...schedule } = scheduleParams.parse({ id: churchId, ...key });
        const context = await resolveChurchContext(await requireActor(), { id });
        return listScheduleCandidates(context, schedule, scheduleCandidatesQuery.parse({ search, page }));
    });
}

export async function addAssignmentAction(churchId: string, key: ScheduleKey, input: AddAssignmentInput, version: string) {
    return runAction(async () => {
        const { id, ...schedule } = scheduleParams.parse({ id: churchId, ...key });
        const context = await resolveChurchContext(await requireActor(), { id });
        const changes = addAssignmentSchema(await getTranslations("Validation")).parse(input);
        await addAssignment(context, schedule, changes, recordVersionSchema.parse(version));
        refreshSchedule(context.church.slug, schedule);
    });
}

export async function moveAssignmentAction(
    churchId: string,
    key: ScheduleKey,
    assignmentId: string,
    input: MoveAssignmentInput,
    version: string,
) {
    return runAction(async () => {
        const { id, assignmentId: assignment, ...schedule } = scheduleAssignmentParams.parse({ id: churchId, ...key, assignmentId });
        const context = await resolveChurchContext(await requireActor(), { id });
        const changes = moveAssignmentSchema(await getTranslations("Validation")).parse(input);
        await moveAssignment(context, schedule, assignment, changes, recordVersionSchema.parse(version));
        refreshSchedule(context.church.slug, schedule);
    });
}

export async function removeAssignmentAction(churchId: string, key: ScheduleKey, assignmentId: string, version: string) {
    return runAction(async () => {
        const { id, assignmentId: assignment, ...schedule } = scheduleAssignmentParams.parse({ id: churchId, ...key, assignmentId });
        const context = await resolveChurchContext(await requireActor(), { id });
        await removeAssignment(context, schedule, assignment, recordVersionSchema.parse(version));
        refreshSchedule(context.church.slug, schedule);
    });
}

export async function discardDraftAction(churchId: string, key: ScheduleKey, version: string) {
    return runAction(async () => {
        const { id, ...schedule } = scheduleParams.parse({ id: churchId, ...key });
        const context = await resolveChurchContext(await requireActor(), { id });
        await discardDraft(context, schedule, recordVersionSchema.parse(version));
        refreshSchedule(context.church.slug, schedule);
    });
}

export async function publishScheduleAction(churchId: string, key: ScheduleKey, version: string) {
    return runAction(async () => {
        const { id, ...schedule } = scheduleParams.parse({ id: churchId, ...key });
        const context = await resolveChurchContext(await requireActor(), { id });
        await publishSchedule(context, schedule, recordVersionSchema.parse(version));
        refreshSchedule(context.church.slug, schedule);
    });
}
