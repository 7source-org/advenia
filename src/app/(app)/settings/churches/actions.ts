"use server";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { authorizeWhatsAppSchema, removePersonSchema, consentAnswerSchema, type ConsentAnswer } from "@/features/privacy/schemas";
import { authorizeOwnWhatsApp, giveOwnConsent, refuseOwnConsent, revokeOwnConsent, leaveChurch } from "@/features/privacy/service";
import { requireActor } from "@/lib/auth";
import { runAction } from "@/lib/action";
export async function answerOwnConsentAction(churchId: string, input: ConsentAnswer, give: boolean) {
    return runAction(async () => {
        const actor = await requireActor();
        const answer = consentAnswerSchema.parse(input);
        if (give) await giveOwnConsent(actor, churchId, answer);
        else await refuseOwnConsent(actor, churchId, answer);
        revalidatePath("/", "layout");
    });
}

export async function revokeOwnConsentAction(churchId: string) {
    return runAction(async () => {
        await revokeOwnConsent(await requireActor(), churchId);
        revalidatePath("/", "layout");
    });
}
export async function leaveChurchAction(churchId: string, input: { confirmation: string }) {
    return runAction(async () => {
        await leaveChurch(await requireActor(), churchId, removePersonSchema(await getTranslations("Validation")).parse(input));
        revalidatePath("/", "layout");
    });
}

export async function authorizeOwnWhatsAppAction(churchId: string, input: unknown) {
    return runAction(async () => authorizeOwnWhatsApp(await requireActor(), churchId, authorizeWhatsAppSchema.parse(input)));
}
