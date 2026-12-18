import { createHash } from "node:crypto";
import { createTranslator } from "next-intl";
import { locales, type Locale } from "@/i18n/config";
import { messagesFor } from "@/i18n/messages";
import { env } from "@/lib/env";

/**
 * The Utility templates Advenia ships, each submitted once per language. A variant with a link carries a URL button
 * whose fixed prefix is the Instance's public origin and the action path; the send supplies a scoped token as suffix.
 */
export const META_TEMPLATES = {
    assignments: { message: "assignments", params: ["church", "count"], link: true },
    reminder: { message: "reminder", params: ["church", "date"], link: true },
    consent_request: { message: "consentRequest", params: ["church"], link: true },
    consent_recorded: { message: "consentRecorded", params: ["church"], link: false },
    assistant_result: { message: "assistantResult", params: ["church"], link: false },
} as const;

export type MetaTemplateName = keyof typeof META_TEMPLATES;
export const metaTemplateNames = Object.keys(META_TEMPLATES) as MetaTemplateName[];

/** Meta has no `es-419`: generic Spanish carries the Latin American translation. */
export const META_LANGUAGES: Record<Locale, string> = { en: "en", "pt-BR": "pt_BR", "es-419": "es" };

/** The path every Meta button opens on this Instance, before the token suffix. */
export const META_ACTION_PATH = "/whatsapp-action/";
const exampleSuffix = "example-access-token";

/** The Instance's public origin, as template buttons link to it; null when Meta would not accept it (not HTTPS). */
export function metaPublicOrigin() {
    const url = new URL(env.NEXT_PUBLIC_APP_URL);
    return url.protocol === "https:" || env.META_ALLOW_LOCAL_URLS ? url.origin : null;
}

/** A variant with a link gets a name per origin: approval of one origin never stands in for another's. */
export function metaTemplateName(name: MetaTemplateName, origin: string | null) {
    if (!origin) return `advenia_${name}`;
    return `advenia_${name}_${createHash("sha256").update(origin).digest("hex").slice(0, 10)}`;
}

/** The components submitted for review: localized body and button, with synthetic examples. */
export async function metaTemplateComponents(name: MetaTemplateName, locale: Locale, origin: string | null) {
    const template = META_TEMPLATES[name];
    const t = createTranslator({ locale, messages: await messagesFor(locale), namespace: "MetaTemplates" });
    const placeholders = Object.fromEntries(template.params.map((param) => [param, `{{${param}}}`]));
    const components: object[] = [
        {
            type: "BODY",
            text: t(`${template.message}.body`, placeholders),
            example: { body_text_named_params: template.params.map((param) => ({ param_name: param, example: t(`examples.${param}`) })) },
        },
    ];
    if (template.link) {
        if (!origin) throw new Error("A template with a link needs the Instance's public origin");
        components.push({
            type: "BUTTONS",
            buttons: [
                {
                    type: "URL",
                    text: t(`${template.message}.button`),
                    url: `${origin}${META_ACTION_PATH}{{1}}`,
                    example: [`${origin}${META_ACTION_PATH}${exampleSuffix}`],
                },
            ],
        });
    }
    return components;
}

export const metaVariants = metaTemplateNames.flatMap((name) => locales.map((locale) => ({ name, locale })));
