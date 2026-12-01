"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { resolveChurchContext } from "@/features/churches/service";
import {
    type CreateServiceInput,
    type CreateServiceSeriesInput,
    type ResolveServiceTimeInput,
    type UpdateServiceInput,
    createServiceSchema,
    createServiceSeriesSchema,
    resolveServiceTimeSchema,
    updateServiceSchema,
} from "@/features/services/schemas";
import {
    createService,
    createServiceSeries,
    deleteService,
    resolveServiceTime,
    setServiceStatus,
    updateService,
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
        revalidatePath(`/${context.church.slug}/services`);
        return service.timeStatus;
    });
}

export async function updateServiceAction(churchId: string, id: string, input: UpdateServiceInput, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: z.uuid().parse(churchId) });
        const changes = updateServiceSchema(await getTranslations("Validation")).parse(input);
        const service = await updateService(context, z.uuid().parse(id), changes, recordVersionSchema.parse(version));
        revalidatePath(`/${context.church.slug}/services`);
        return service.localDate;
    });
}

export async function changeServiceLifecycleAction(churchId: string, id: string, action: "cancel" | "reopen" | "delete", version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: z.uuid().parse(churchId) });
        const serviceId = z.uuid().parse(id);
        const expected = recordVersionSchema.parse(version);
        switch (z.enum(["cancel", "reopen", "delete"]).parse(action)) {
            case "cancel":
                await setServiceStatus(context, serviceId, "cancelled", expected);
                break;
            case "reopen":
                await setServiceStatus(context, serviceId, "scheduled", expected);
                break;
            case "delete":
                await deleteService(context, serviceId, expected);
                break;
        }
        revalidatePath(`/${context.church.slug}/services`);
    });
}

export async function createServiceSeriesAction(churchId: string, input: CreateServiceSeriesInput) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: z.uuid().parse(churchId) });
        await createServiceSeries(context, createServiceSeriesSchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}/services`);
    });
}
