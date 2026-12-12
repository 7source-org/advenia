"use server";
import { previewRetention, requestAllConsent, resendPendingConsent } from "@/features/privacy/service";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import {
    type ChurchSettingsInput,
    type ChurchSlugInput,
    churchSettingsSchema,
    churchSlugSchema,
    confirmationDeadlineInputSchema,
    reminderDaysInputSchema,
    updateChurchSchema,
} from "@/features/churches/schemas";
import { updateChurch, resolveChurchContext } from "@/features/churches/service";
import { retentionMonthsSchema, type DataProtectionContactInput, dataProtectionContactInputSchema } from "@/features/privacy/schemas";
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

/** The Data protection contact, from the settings' Privacy section or the Home's privacy setup card. */
export async function updateDataProtectionContactAction(churchId: string, input: DataProtectionContactInput, version: string) {
    return runAction(async () => {
        const actor = await requireActor();
        const dataProtectionContact = dataProtectionContactInputSchema(await getTranslations("Validation")).parse(input);
        const church = await updateChurch(actor, churchId, { dataProtectionContact }, new Date(version));
        // Shown on the Home's setup card and in the settings
        revalidatePath("/", "layout");
        return church;
    });
}

export async function updateRequireConsentAction(churchId: string, requireConsent: boolean, version: string) {
    return runAction(async () => {
        const input = updateChurchSchema(await getTranslations("Validation")).parse({ requireConsent });
        await updateChurch(await requireActor(), churchId, input, new Date(version));
        revalidatePath("/", "layout");
    });
}

export async function requestAllConsentAction(churchId: string) {
    return runAction(async () => requestAllConsent(await resolveChurchContext(await requireActor(), { id: churchId })));
}

/** A new request to everyone whose Consent is pending without a link that works. */
export async function resendPendingConsentAction(churchId: string) {
    return runAction(async () => resendPendingConsent(await resolveChurchContext(await requireActor(), { id: churchId })));
}

export async function previewRetentionAction(churchId: string, months: unknown) {
    return runAction(async () =>
        previewRetention(await resolveChurchContext(await requireActor(), { id: churchId }), retentionMonthsSchema.parse(months)),
    );
}
export async function updateRetentionAction(churchId: string, months: unknown, version: string) {
    return runAction(async () => {
        await updateChurch(await requireActor(), churchId, { retentionMonths: retentionMonthsSchema.parse(months) }, new Date(version));
        revalidatePath("/", "layout");
    });
}

export async function updateConfirmationDeadlineAction(churchId: string, days: unknown, version: string) {
    return runAction(async () => {
        const confirmationDeadlineDays = confirmationDeadlineInputSchema(await getTranslations("Validation")).parse(days);
        const church = await updateChurch(await requireActor(), churchId, { confirmationDeadlineDays }, new Date(version));
        revalidatePath("/", "layout");
        return church;
    });
}

export async function updateReminderDaysAction(churchId: string, days: unknown, version: string) {
    return runAction(async () => {
        const reminderDays = reminderDaysInputSchema(await getTranslations("Validation")).parse(days);
        const church = await updateChurch(await requireActor(), churchId, { reminderDays }, new Date(version));
        revalidatePath("/", "layout");
        return church;
    });
}
