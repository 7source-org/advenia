"use server";
import { consentAnswerSchema, type ConsentAnswer } from "@/features/privacy/schemas";
import { giveConsent, refuseConsent } from "@/features/privacy/service";
import { runAction } from "@/lib/action";
export async function answerConsentAction(token: string, input: ConsentAnswer, give: boolean) {
    return runAction(async () => {
        const answer = consentAnswerSchema.parse(input);
        return give ? giveConsent(null, token, answer) : (await refuseConsent(null, token, answer), null);
    });
}
