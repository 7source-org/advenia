"use server";
import { authorizeWhatsAppSchema, consentAnswerSchema, type ConsentAnswer } from "@/features/privacy/schemas";
import { authorizeRequestedWhatsApp, giveConsent, refuseConsent } from "@/features/privacy/service";
import { runAction } from "@/lib/action";
export async function answerConsentAction(token: string, input: ConsentAnswer, give: boolean) {
    return runAction(async () => {
        const answer = consentAnswerSchema.parse(input);
        return give ? giveConsent(null, token, answer) : (await refuseConsent(null, token, answer), null);
    });
}
export async function authorizeRequestedWhatsAppAction(token: string, input: unknown) {
    return runAction(() => authorizeRequestedWhatsApp(null, token, authorizeWhatsAppSchema.parse(input)));
}
