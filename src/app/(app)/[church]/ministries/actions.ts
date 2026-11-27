"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import {
    type AddFromMinistryCatalogFormValues,
    type CreateMinistryFormValues,
    type MinistryLeader,
    type NameMinistryLeaderFormValues,
    type UpdateMinistryFormValues,
    addFromMinistryCatalogSchema,
    createMinistrySchema,
    listLeaderCandidatesQuery,
    nameMinistryLeaderSchema,
    updateMinistrySchema,
} from "@/features/ministries/schemas";
import {
    addFromMinistryCatalog,
    createMinistry,
    deleteMinistry,
    listLeaderCandidates,
    nameMinistryLeader,
    removeMinistryLeader,
    updateMinistry,
} from "@/features/ministries/service";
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

// ── Ministry leaders ─────────────────────────────────────────────────────────

/** The people the picker offers (name and photo only), first page of the search. */
export async function searchLeaderCandidatesAction(churchId: string, ministryId: string, search: string) {
    return runAction(async (): Promise<MinistryLeader[]> => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const query = listLeaderCandidatesQuery.parse({ search: search.trim() || undefined, pageSize: 10 });
        return (await listLeaderCandidates(context, ministryId, query)).data;
    });
}

export async function nameMinistryLeaderAction(churchId: string, ministryId: string, input: NameMinistryLeaderFormValues) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await nameMinistryLeader(context, ministryId, nameMinistryLeaderSchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}/ministries`, "layout");
    });
}

/** Removes a leader; the actor removing themselves steps down. */
export async function removeMinistryLeaderAction(churchId: string, ministryId: string, personId: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await removeMinistryLeader(context, ministryId, personId);
        revalidatePath(`/${context.church.slug}/ministries`, "layout");
    });
}
