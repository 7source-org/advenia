import type { Locale } from "./config";

/** The translations of a language (`messages/<locale>.json`), for pages, e-mails and services that name things. */
export async function messagesFor(locale: Locale) {
    return (await import(`../../messages/${locale}.json`)).default as typeof import("../../messages/en.json");
}
