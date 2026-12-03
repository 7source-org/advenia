"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { resolveChurchContext } from "@/features/churches/service";
import {
    type CreateServiceInput,
    type CreateServiceSeriesInput,
    type PauseServiceSeriesInput,
    type ResolveServiceTimeInput,
    type ResumeServiceSeriesInput,
    type UpdateServiceInput,
    type UpdateServiceSeriesInput,
    createServiceSchema,
    createServiceSeriesSchema,
    pauseServiceSeriesSchema,
    resolveServiceTimeSchema,
    resumeServiceSeriesSchema,
    updateServiceSchema,
    updateServiceSeriesSchema,
} from "@/features/services/schemas";
import {
    createService,
    createServiceSeries,
    deleteService,
    pauseServiceSeries,
    resolveServiceTime,
    resumeServiceSeries,
    changeServiceStatus,
    updateService,
    updateServiceSeries,
} from "@/features/services/service";
import { recordVersionSchema } from "@/lib/api/concurrency";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

export async function createServiceAction(churchId: string, input: CreateServiceInput) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: z.uuid().parse(churchId) });
        const service = await createService(context, createServiceSchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}/services`);
        return service.localDate;
    });
}

export async function resolveServiceTimeAction(churchId: string, id: string, input: ResolveServiceTimeInput, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: z.uuid().parse(churchId) });
        const choices = resolveServiceTimeSchema(await getTranslations("Validation")).parse(input);
        const service = await resolveServiceTime(context, z.uuid().parse(id), choices, recordVersionSchema.parse(version));
        revalidatePath(`/${context.church.slug}`);
        revalidatePath(`/${context.church.slug}/services`);
        revalidatePath(`/${context.church.slug}/schedules`);
        return service.timeStatus;
    });
}

export async function updateServiceAction(churchId: string, id: string, input: UpdateServiceInput, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: z.uuid().parse(churchId) });
        const changes = updateServiceSchema(await getTranslations("Validation")).parse(input);
        const service = await updateService(context, z.uuid().parse(id), changes, recordVersionSchema.parse(version));
        revalidatePath(`/${context.church.slug}`);
        revalidatePath(`/${context.church.slug}/services`);
        revalidatePath(`/${context.church.slug}/schedules`);
        return service.localDate;
    });
}

export async function changeServiceLifecycleAction(churchId: string, id: string, action: "cancel" | "reopen" | "delete", version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: z.uuid().parse(churchId) });
        const serviceId = z.uuid().parse(id);
        const expected = recordVersionSchema.parse(version);
        const change = z.enum(["cancel", "reopen", "delete"]).parse(action);
        if (change === "delete") await deleteService(context, serviceId, expected);
        else await changeServiceStatus(context, serviceId, change, expected);
        revalidatePath(`/${context.church.slug}`);
        revalidatePath(`/${context.church.slug}/services`);
        revalidatePath(`/${context.church.slug}/schedules`);
    });
}

export async function createServiceSeriesAction(churchId: string, input: CreateServiceSeriesInput) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: z.uuid().parse(churchId) });
        await createServiceSeries(context, createServiceSeriesSchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}/services`);
    });
}

export async function updateServiceSeriesAction(churchId: string, id: string, input: UpdateServiceSeriesInput, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: z.uuid().parse(churchId) });
        const changes = updateServiceSeriesSchema(await getTranslations("Validation")).parse(input);
        await updateServiceSeries(context, z.uuid().parse(id), changes, recordVersionSchema.parse(version));
        revalidatePath(`/${context.church.slug}/services`);
    });
}

export async function pauseServiceSeriesAction(churchId: string, id: string, input: PauseServiceSeriesInput, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: z.uuid().parse(churchId) });
        const dates = pauseServiceSeriesSchema(await getTranslations("Validation")).parse(input);
        await pauseServiceSeries(context, z.uuid().parse(id), dates, recordVersionSchema.parse(version));
        revalidatePath(`/${context.church.slug}/services`);
    });
}

export async function resumeServiceSeriesAction(churchId: string, id: string, input: ResumeServiceSeriesInput, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: z.uuid().parse(churchId) });
        const dates = resumeServiceSeriesSchema(await getTranslations("Validation")).parse(input);
        await resumeServiceSeries(context, z.uuid().parse(id), dates, recordVersionSchema.parse(version));
        revalidatePath(`/${context.church.slug}/services`);
    });
}
