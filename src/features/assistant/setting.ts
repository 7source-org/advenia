import { createTranslator } from "next-intl";
import type { Actor } from "@/lib/auth";
import { ApiError } from "@/lib/api/errors";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { isLocale } from "@/i18n/config";
import { formatterFor } from "@/i18n/formats";
import { messagesFor } from "@/i18n/messages";
import { resolveChurchContext } from "@/features/churches/service";
import { churchIdentity, getAssistantAccess, privateLinks } from "./access";
import { effectiveMode } from "./operations";
import { linkSafeguards } from "./safeguards";
import type { ToolContext } from "./toolkit";

// Who is chatting on a Link and what the assistant acts with for them: shared by conversations and confirmations.

/** The Link, if its own Person may chat on it now. */
export async function chatLink(actor: Actor, linkId: string) {
    const access = actor.via === "whatsapp" ? (await privateLinks(actor, linkId))[0] : await getAssistantAccess(actor, linkId);
    if (!access?.canChat) {
        throw ApiError.forbidden("The assistant is not available on this Link", "AI_NOT_ELIGIBLE");
    }
    return access;
}

/** Who is chatting and how the assistant is framed for them. */
export async function chatSetting(actor: Actor, linkId: string) {
    const access = await chatLink(actor, linkId);
    const [link, user, safeguards] = await Promise.all([
        db.link.findUniqueOrThrow({
            where: { id: linkId },
            select: { church: { select: { assistant: true, defaultLanguage: true, timeZone: true } } },
        }),
        db.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { locale: true, timeZone: true } }),
        linkSafeguards(linkId),
    ]);
    const language = [user.locale, link.church.defaultLanguage].find(isLocale) ?? env.APP_DEFAULT_LOCALE;
    return {
        access,
        identity: churchIdentity(link.church.assistant),
        locale: language,
        timeZone: user.timeZone ?? link.church.timeZone ?? env.APP_DEFAULT_TIMEZONE,
        safeguards,
    };
}
export type Setting = Awaited<ReturnType<typeof chatSetting>>;

/**
 * What the tools of a turn (or an approved confirmation) act with: the Person's current standing in the Church and its
 * current confirmation policies, read again every time.
 */
export async function toolContext(actor: Actor, setting: Setting, request: string): Promise<ToolContext> {
    const { locale, timeZone, identity } = setting;
    const t = createTranslator({ locale, messages: await messagesFor(locale), namespace: "AssistantBlocks" });
    const policies = createTranslator({ locale, messages: await messagesFor(locale), namespace: "AssistantPolicies.operations" });
    return {
        operationLabel: (name) => policies(name),
        actor,
        church: await resolveChurchContext(actor, { id: setting.access.churchId }),
        locale,
        timeZone,
        request,
        t: (key, values) => t(key as Parameters<typeof t>[0], values),
        format: formatterFor(locale, timeZone),
        mode: (operation) => effectiveMode(identity.policies, operation),
    };
}
