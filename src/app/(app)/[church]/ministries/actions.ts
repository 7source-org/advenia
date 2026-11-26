"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import {
    type AddFromMinistryCatalogFormValues,
    type CreateMinistryFormValues,
    type UpdateMinistryFormValues,
    addFromMinistryCatalogSchema,
    createMinistrySchema,
    updateMinistrySchema,
} from "@/features/ministries/schemas";
import { addFromMinistryCatalog, createMinistry, deleteMinistry, updateMinistry } from "@/features/ministries/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

export async function createMinistryAction(churchId: string, input: CreateMinistryFormValues) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await createMinistry(context, createMinistrySchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}/ministries`);
    });
}

/** `version` = the Ministry's updatedAt when the screen loaded: fails with STALE_RESOURCE if someone changed it since. */
export async function updateMinistryAction(churchId: string, id: string, input: UpdateMinistryFormValues, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await updateMinistry(context, id, updateMinistrySchema(await getTranslations("Validation")).parse(input), new Date(version));
        revalidatePath(`/${context.church.slug}/ministries`);
    });
}

export async function deleteMinistryAction(churchId: string, id: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await deleteMinistry(context, id);
        revalidatePath(`/${context.church.slug}/ministries`);
    });
}

export async function addFromMinistryCatalogAction(churchId: string, input: AddFromMinistryCatalogFormValues) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await addFromMinistryCatalog(context, addFromMinistryCatalogSchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}/ministries`);
    });
}
