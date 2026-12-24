"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import {
    type AddAssignmentInput,
    type ApplyMonthAutoFillInput,
    type ApplySingleAutoFillInput,
    type AssignmentResponse,
    type MonthSheetsQuery,
    type MoveAssignmentInput,
    type PublishMonthInput,
    type SaveCoverageInput,
    type ScheduleKey,
    addAssignmentSchema,
    applyMonthAutoFillSchema,
    applySingleAutoFillSchema,
    monthAutoFillPreviewQuery,
    monthPublishPreviewQuery,
    monthSheetsQuery,
    moveAssignmentSchema,
    publishMonthSchema,
    respondToAssignmentSchema,
    saveCoverageSchema,
    scheduleAssignmentParams,
    scheduleCandidatesQuery,
    scheduleParams,
    singleAutoFillPreviewQuery,
} from "@/features/schedules/schemas";
import {
    addAssignment,
    applyMonthSchedulesAutoFill,
    applySingleScheduleAutoFill,
    discardDraft,
    listScheduleCandidates,
    moveAssignment,
    previewMonthSchedulesAutoFill,
    previewMonthSheets,
    previewMonthlyPublication,
    previewSingleScheduleAutoFill,
    publishMonthSchedules,
    publishSchedule,
    removeAssignment,
    removeSchedule,
    resendAssignmentNotification,
    respondToAssignment,
    saveCoverage,
} from "@/features/schedules/service";
import { conflictDetails } from "./conflict-details";
import { serviceChurchParams } from "@/features/services/schemas";
import { runAction } from "@/lib/action";
import { recordVersionSchema } from "@/lib/api/concurrency";
import { requireActor } from "@/lib/auth";

function refreshSchedule(slug: string, { serviceId, ministryId }: ScheduleKey) {
    const href = `/${slug}/schedules`;
    revalidatePath(`/${slug}`);
    revalidatePath(href);
    revalidatePath(`${href}/${serviceId}/${ministryId}`);
}

export async function saveCoverageAction(churchId: string, key: ScheduleKey, input: SaveCoverageInput, version: string) {
    return runAction(async () => {
        const { id, ...schedule } = scheduleParams.parse({ id: churchId, ...key });
        const context = await resolveChurchContext(await requireActor(), { id });
        const changes = saveCoverageSchema(await getTranslations("Validation")).parse(input);
        const { updatedAt } = await saveCoverage(context, schedule, changes, recordVersionSchema.parse(version));
        refreshSchedule(context.church.slug, schedule);
        return { targetOverride: changes.targetOverride, version: updatedAt.toISOString() };
    });
}

export async function searchSchedulePeopleAction(churchId: string, key: ScheduleKey, search: string, page: number, positionId?: string) {
    return runAction(async () => {
        const { id, ...schedule } = scheduleParams.parse({ id: churchId, ...key });
        const context = await resolveChurchContext(await requireActor(), { id });
        const candidates = await listScheduleCandidates(context, schedule, scheduleCandidatesQuery.parse({ search, page, positionId }));
        return {
            candidates,
            details: await conflictDetails(
                context,
                candidates.data.flatMap(({ conflicts }) => conflicts),
            ),
        };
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

export async function removeScheduleAction(churchId: string, key: ScheduleKey, version: string) {
    return runAction(async () => {
        const { id, ...schedule } = scheduleParams.parse({ id: churchId, ...key });
        const context = await resolveChurchContext(await requireActor(), { id });
        await removeSchedule(context, schedule, recordVersionSchema.parse(version));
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

export async function previewMonthlyPublicationAction(churchId: string, month: string, ministryId: string) {
    return runAction(async () => {
        const { id } = serviceChurchParams.parse({ id: churchId });
        const context = await resolveChurchContext(await requireActor(), { id });
        return previewMonthlyPublication(context, monthPublishPreviewQuery.parse({ month, ministryId }));
    });
}

/** What to know before printing a month's sheets: those of one Ministry, or (with none) the whole month's. */
export async function previewMonthSheetsAction(churchId: string, query: MonthSheetsQuery) {
    return runAction(async () => {
        const { id } = serviceChurchParams.parse({ id: churchId });
        const context = await resolveChurchContext(await requireActor(), { id });
        return previewMonthSheets(context, monthSheetsQuery.parse(query));
    });
}

export async function publishMonthSchedulesAction(churchId: string, input: PublishMonthInput) {
    return runAction(async () => {
        const { id } = serviceChurchParams.parse({ id: churchId });
        const context = await resolveChurchContext(await requireActor(), { id });
        const parsed = publishMonthSchema(await getTranslations("Validation")).parse(input);
        const result = await publishMonthSchedules(context, parsed);
        revalidatePath(`/${context.church.slug}`);
        revalidatePath(`/${context.church.slug}/schedules`);
        return result;
    });
}

export async function respondToAssignmentAction(
    churchId: string,
    key: ScheduleKey,
    assignmentId: string,
    response: AssignmentResponse,
    publishedAt: string,
) {
    return runAction(async () => {
        const { id, assignmentId: assignment, ...schedule } = scheduleAssignmentParams.parse({ id: churchId, ...key, assignmentId });
        const context = await resolveChurchContext(await requireActor(), { id });
        const input = respondToAssignmentSchema.parse({ response, publishedAt });
        await respondToAssignment(context, schedule, assignment, input);
        refreshSchedule(context.church.slug, schedule);
    });
}

/** Resends an Assignment's Notification to its Person, as the Assignment stands now. */
export async function resendAssignmentAction(churchId: string, key: ScheduleKey, assignmentId: string) {
    return runAction(async () => {
        const { id, assignmentId: assignment, ...schedule } = scheduleAssignmentParams.parse({ id: churchId, ...key, assignmentId });
        const context = await resolveChurchContext(await requireActor(), { id });
        await resendAssignmentNotification(context, schedule, assignment);
        refreshSchedule(context.church.slug, schedule);
    });
}

export async function previewSingleAutoFillAction(churchId: string, key: ScheduleKey, variant = 0) {
    return runAction(async () => {
        const { id, ...schedule } = scheduleParams.parse({ id: churchId, ...key });
        const context = await resolveChurchContext(await requireActor(), { id });
        return previewSingleScheduleAutoFill(context, schedule, singleAutoFillPreviewQuery.parse({ variant }));
    });
}

export async function applySingleAutoFillAction(churchId: string, key: ScheduleKey, input: ApplySingleAutoFillInput) {
    return runAction(async () => {
        const { id, ...schedule } = scheduleParams.parse({ id: churchId, ...key });
        const context = await resolveChurchContext(await requireActor(), { id });
        const parsed = applySingleAutoFillSchema.parse(input);
        const result = await applySingleScheduleAutoFill(context, schedule, parsed);
        refreshSchedule(context.church.slug, schedule);
        return result;
    });
}

export async function previewMonthAutoFillAction(churchId: string, month: string, ministryId?: string, variant = 0) {
    return runAction(async () => {
        const { id } = serviceChurchParams.parse({ id: churchId });
        const context = await resolveChurchContext(await requireActor(), { id });
        const query = monthAutoFillPreviewQuery.parse({ month, ...(ministryId && { ministryId }), variant });
        return previewMonthSchedulesAutoFill(context, query);
    });
}

export async function applyMonthAutoFillAction(churchId: string, input: ApplyMonthAutoFillInput) {
    return runAction(async () => {
        const { id } = serviceChurchParams.parse({ id: churchId });
        const context = await resolveChurchContext(await requireActor(), { id });
        const parsed = applyMonthAutoFillSchema.parse(input);
        const result = await applyMonthSchedulesAutoFill(context, parsed);
        revalidatePath(`/${context.church.slug}`);
        revalidatePath(`/${context.church.slug}/schedules`);
        return result;
    });
}
