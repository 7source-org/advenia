"use server";

import { revalidatePath } from "next/cache";
import { getLocale, getTranslations } from "next-intl/server";
import {
    type CreateChurchInput,
    type DeleteChurchInput,
    createChurchSchema,
    deleteChurchSchema,
    updateChurchSchema,
} from "@/features/churches/schemas";
import { startChurchImport } from "@/features/church-transfer/church-import";
import { type StartChurchImportInput, startChurchImportSchema } from "@/features/church-transfer/schemas";
import { createChurch, deleteChurch, updateChurch } from "@/features/churches/service";
import { refreshGuides } from "@/features/assistant/service";
import { countryOptions } from "@/i18n/countries";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

/** Every country with its time zones, for the fields that choose them: too long to come with the pages that have one. */
export async function listCountriesAction() {
    return runAction(async () => {
        await requireActor();
        return countryOptions(await getLocale());
    });
}

export async function createChurchAction(input: CreateChurchInput) {
    return runAction(async () => {
        const actor = await requireActor();
        await createChurch(actor, createChurchSchema(await getTranslations("Validation")).parse(input));
        revalidatePath("/churches");
    });
}

/** Starts importing an uploaded export. A taken address comes back with it in the result's `details`, to ask for another. */
export async function startChurchImportAction(input: StartChurchImportInput) {
    return runAction(async () => {
        const actor = await requireActor();
        const started = await startChurchImport(actor, startChurchImportSchema(await getTranslations("Validation")).parse(input));
        revalidatePath("/churches");
        return started;
    });
}

/** Deactivates or reactivates a Church. `version` = its updatedAt when the list loaded (STALE_RESOURCE if it changed). */
export async function setChurchActiveAction(id: string, active: boolean, version: string) {
    return runAction(async () => {
        const input = updateChurchSchema(await getTranslations("Validation"))
            .pick({ active: true })
            .required()
            .parse({ active });
        await updateChurch(await requireActor(), id, input, new Date(version));
        // Its people's switchers and landing change too
        revalidatePath("/", "layout");
    });
}

export async function deleteChurchAction(id: string, input: DeleteChurchInput) {
    return runAction(async () => {
        await deleteChurch(await requireActor(), id, deleteChurchSchema(await getTranslations("Validation")).parse(input));
        revalidatePath("/", "layout");
    });
}

/** Queues a refresh of the official documentation cache. */
export async function refreshGuidesAction() {
    return runAction(async () => {
        const status = await refreshGuides(await requireActor());
        revalidatePath("/churches/ai");
        return status;
    });
}
