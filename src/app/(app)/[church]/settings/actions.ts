"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { type ChurchSettingsInput, type ChurchSlugInput, churchSettingsSchema, churchSlugSchema } from "@/features/churches/schemas";
import { updateChurch } from "@/features/churches/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

// `version` = the Church's updatedAt when the screen loaded: fails with STALE_RESOURCE if someone changed it since.

export async function updateChurchSettingsAction(churchId: string, input: ChurchSettingsInput, version: string) {
    return runAction(async () => {
        const actor = await requireActor();
        const settings = churchSettingsSchema(await getTranslations("Validation")).parse(input);
        const church = await updateChurch(actor, churchId, settings, new Date(version));
        // The name shows in the shell and the language may change every page of the Church
        revalidatePath("/", "layout");
        return church;
    });
}

export async function changeChurchSlugAction(churchId: string, input: ChurchSlugInput, version: string) {
    return runAction(async () => {
        const actor = await requireActor();
        const { slug } = churchSlugSchema(await getTranslations("Validation")).parse(input);
        const church = await updateChurch(actor, churchId, { slug }, new Date(version));
        revalidatePath("/", "layout");
        return church;
    });
}
