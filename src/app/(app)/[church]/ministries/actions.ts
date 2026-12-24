"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import {
    type AddFromMinistryCatalogFormValues,
    type AddMinistryPersonFormValues,
    type CreateMinistryFormValues,
    type MinistryNoteInput,
    type MinistryLeader,
    type NameMinistryLeaderFormValues,
    type UpdateMinistryFormValues,
    type UpdateMinistryPersonPositionsFormValues,
    addFromMinistryCatalogSchema,
    addMinistryPersonSchema,
    createMinistrySchema,
    listLeaderCandidatesQuery,
    listPeopleCandidatesQuery,
    ministryNoteSchema,
    nameMinistryLeaderSchema,
    updateMinistryPersonPositionsSchema,
    updateMinistrySchema,
} from "@/features/ministries/schemas";
import {
    addFromMinistryCatalog,
    addMinistryPerson,
    createMinistry,
    deleteMinistry,
    listLeaderCandidates,
    listPeopleCandidates,
    nameMinistryLeader,
    removeMinistryLeader,
    removeMinistryPerson,
    updateMinistry,
    updateMinistryPersonPositions,
} from "@/features/ministries/service";
import { runAction } from "@/lib/action";
import { recordVersionSchema } from "@/lib/api/concurrency";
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

/** The Ministry's note, by its leaders or the Church administrators; `version` as for `updateMinistryAction`. Returns the new one. */
export async function updateMinistryNoteAction(churchId: string, id: string, input: MinistryNoteInput, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const { note } = ministryNoteSchema(await getTranslations("Validation")).parse(input);
        const ministry = await updateMinistry(context, id, { note }, new Date(version));
        revalidatePath(`/${context.church.slug}/ministries/${id}`);
        return { note: ministry.note, version: ministry.updatedAt.toISOString() };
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

/** A person a picker of the Ministry offers: every field is named, so nothing else travels. */
export type PersonCandidate = { id: string; name: string; photo: string | null; minor: boolean };

const toCandidate = ({ personId, name, photo, minor = false }: MinistryLeader): PersonCandidate => ({ id: personId, name, photo, minor });

// ── Ministry leaders ─────────────────────────────────────────────────────────

/** The people the picker offers (name, photo and whether they are a minor), first page of the search. */
export async function searchLeaderCandidatesAction(churchId: string, ministryId: string, search: string) {
    return runAction(async (): Promise<PersonCandidate[]> => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const query = listLeaderCandidatesQuery.parse({ search: search.trim() || undefined, pageSize: 10 });
        return (await listLeaderCandidates(context, ministryId, query)).data.map(toCandidate);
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

// ── Who serves in a Ministry ─────────────────────────────────────────────────

/** The people "Add person" offers (name, photo and whether they are a minor), first page of the search. */
export async function searchPeopleCandidatesAction(churchId: string, ministryId: string, search: string) {
    return runAction(async (): Promise<PersonCandidate[]> => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const query = listPeopleCandidatesQuery.parse({ search: search.trim() || undefined, pageSize: 10 });
        return (await listPeopleCandidates(context, ministryId, query)).data.map(toCandidate);
    });
}

/** Adds a Person to who serves; the Ministry page and the People list both show it, so the whole Church is revalidated. */
export async function addMinistryPersonAction(churchId: string, ministryId: string, input: AddMinistryPersonFormValues) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await addMinistryPerson(context, ministryId, addMinistryPersonSchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}`, "layout");
    });
}

/** Removes a Person from who serves; the actor removing themselves leaves the Ministry. */
export async function removeMinistryPersonAction(churchId: string, ministryId: string, personId: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await removeMinistryPerson(context, ministryId, personId);
        revalidatePath(`/${context.church.slug}`, "layout");
    });
}

/** Sets a serving Person's Position scope in the Ministry ("any Position" or specific active Positions). */
export async function updateMinistryPersonPositionsAction(
    churchId: string,
    ministryId: string,
    personId: string,
    input: UpdateMinistryPersonPositionsFormValues,
    version: string,
) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const parsed = updateMinistryPersonPositionsSchema(await getTranslations("Validation")).parse(input);
        await updateMinistryPersonPositions(context, ministryId, personId, parsed, recordVersionSchema.parse(version));
        revalidatePath(`/${context.church.slug}`, "layout");
    });
}
