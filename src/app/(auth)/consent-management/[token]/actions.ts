"use server";
import { getTranslations } from "next-intl/server";
import { authorizeWhatsAppSchema, chooseWhatsAppDestinationsSchema, removePersonSchema } from "@/features/privacy/schemas";
import { authorizeManagedWhatsApp, chooseWhatsAppDestinations, removeManagedData, revokeConsent } from "@/features/privacy/service";
import { runAction } from "@/lib/action";
export async function revokeManagedConsentAction(token: string) {
    return runAction(() => revokeConsent(null, token));
}
export async function removeManagedDataAction(token: string, input: { confirmation: string }) {
    return runAction(async () => removeManagedData(null, token, removePersonSchema(await getTranslations("Validation")).parse(input)));
}
export async function chooseWhatsAppDestinationsAction(token: string, input: unknown) {
    return runAction(() => chooseWhatsAppDestinations(null, token, chooseWhatsAppDestinationsSchema.parse(input)));
}
export async function authorizeManagedWhatsAppAction(token: string, input: unknown) {
    return runAction(() => authorizeManagedWhatsApp(null, token, authorizeWhatsAppSchema.parse(input)));
}
