"use server";
import { getTranslations } from "next-intl/server";
import { removePersonSchema } from "@/features/privacy/schemas";
import { removeManagedData, revokeConsent } from "@/features/privacy/service";
import { runAction } from "@/lib/action";
export async function revokeManagedConsentAction(token: string) {
    return runAction(() => revokeConsent(null, token));
}
export async function removeManagedDataAction(token: string, input: { confirmation: string }) {
    return runAction(async () => removeManagedData(null, token, removePersonSchema(await getTranslations("Validation")).parse(input)));
}
