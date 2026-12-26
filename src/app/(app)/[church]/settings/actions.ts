"use server";
import { previewConsentRecipients, previewRetention, requestAllConsent, resendPendingConsent } from "@/features/privacy/service";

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
import {
    type ConsentRequestScope,
    type DataProtectionContactInput,
    consentBulkRequestSchema,
    consentRecipientsQuery,
    dataProtectionContactInputSchema,
    retentionMonthsSchema,
} from "@/features/privacy/schemas";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

// `version` = the Church's updatedAt when the screen loaded: fails with STALE_RESOURCE if someone changed it since. The answer
// has what the card saved and the new version, for the cards still being filled in beside it.
const versionOf = ({ updatedAt }: { updatedAt: Date }) => updatedAt.toISOString();

export async function updateChurchSettingsAction(churchId: string, input: ChurchSettingsInput, version: string) {
    return runAction(async () => {
        const actor = await requireActor();
        const settings = churchSettingsSchema(await getTranslations("Validation")).parse(input);
        const church = await updateChurch(actor, churchId, settings, new Date(version));
        // The name shows in the shell and the language may change every page of the Church
        revalidatePath("/", "layout");
        const { name, country, timeZone, defaultLanguage } = church;
        return { name, country, timeZone, defaultLanguage, version: versionOf(church) };
    });
}

export async function changeChurchSlugAction(churchId: string, input: ChurchSlugInput, version: string) {
    return runAction(async () => {
        const actor = await requireActor();
        const { slug } = churchSlugSchema(await getTranslations("Validation")).parse(input);
        const church = await updateChurch(actor, churchId, { slug }, new Date(version));
        revalidatePath("/", "layout");
        return { slug: church.slug, version: versionOf(church) };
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
        return { contact: church.dataProtectionContact, version: versionOf(church) };
    });
}

export async function updateRequireConsentAction(churchId: string, requireConsent: boolean, version: string) {
    return runAction(async () => {
        const input = updateChurchSchema(await getTranslations("Validation")).parse({ requireConsent });
        const church = await updateChurch(await requireActor(), churchId, input, new Date(version));
        revalidatePath("/", "layout");
        return { requireConsent: church.requireConsent, version: versionOf(church) };
    });
}

/** How many people a bulk Consent request would message now, asked before sending it. */
export async function previewConsentRecipientsAction(churchId: string, scope: ConsentRequestScope) {
    return runAction(async () =>
        previewConsentRecipients(
            await resolveChurchContext(await requireActor(), { id: churchId }),
            consentRecipientsQuery.parse({ scope }).scope,
        ),
    );
}

/** Sends to the people shown (their `digest`), or to no one (STALE_RESOURCE) if they changed since. */
export async function requestConsentInBulkAction(churchId: string, scope: ConsentRequestScope, digest: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const send = consentRecipientsQuery.parse({ scope }).scope === "all" ? requestAllConsent : resendPendingConsent;
        return send(context, consentBulkRequestSchema.required().parse({ expectedRecipients: digest }).expectedRecipients);
    });
}

export async function previewRetentionAction(churchId: string, months: unknown) {
    return runAction(async () =>
        previewRetention(await resolveChurchContext(await requireActor(), { id: churchId }), retentionMonthsSchema.parse(months)),
    );
}
export async function updateRetentionAction(churchId: string, months: unknown, version: string) {
    return runAction(async () => {
        const change = { retentionMonths: retentionMonthsSchema.parse(months) };
        const church = await updateChurch(await requireActor(), churchId, change, new Date(version));
        revalidatePath("/", "layout");
        return { months: church.retentionMonths, version: versionOf(church) };
    });
}

export async function updateConfirmationDeadlineAction(churchId: string, days: unknown, version: string) {
    return runAction(async () => {
        const confirmationDeadlineDays = confirmationDeadlineInputSchema(await getTranslations("Validation")).parse(days);
        const church = await updateChurch(await requireActor(), churchId, { confirmationDeadlineDays }, new Date(version));
        revalidatePath("/", "layout");
        return { days: church.confirmationDeadlineDays, version: versionOf(church) };
    });
}

export async function updateReminderDaysAction(churchId: string, days: unknown, version: string) {
    return runAction(async () => {
        const reminderDays = reminderDaysInputSchema(await getTranslations("Validation")).parse(days);
        const church = await updateChurch(await requireActor(), churchId, { reminderDays }, new Date(version));
        revalidatePath("/", "layout");
        return { days: church.reminderDays, version: versionOf(church) };
    });
}
