"use server";
import { revalidatePath } from "next/cache";
import { consentAnswerSchema, type ConsentAnswer } from "@/features/privacy/schemas";
import { giveOwnConsent, refuseOwnConsent } from "@/features/privacy/service";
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
