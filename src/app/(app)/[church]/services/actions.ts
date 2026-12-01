"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { resolveChurchContext } from "@/features/churches/service";
import {
    type CreateServiceInput,
    type ResolveServiceTimeInput,
    createServiceSchema,
    resolveServiceTimeSchema,
} from "@/features/services/schemas";
import { createService, resolveServiceTime } from "@/features/services/service";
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
