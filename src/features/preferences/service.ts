import { isLocale } from "@/i18n/config";
import { isTimeZone } from "@/i18n/time-zone";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { activeGuardianLink, resolveWhatsAppPreference } from "@/features/whatsapp/channel-preference";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import type { Preferences, UpdatePreferencesInput } from "./schemas";

// Preferences of the actor: language and time zone (on the login), and whether they receive reminders (on their
// Person, Instance-wide). Used by the Settings page, the language switcher and GET/PATCH /api/v1/me/preferences.

export async function getPreferences(actor: Actor): Promise<Preferences> {
    const user = await db.user.findUnique({ where: { id: actor.userId }, select: { locale: true, timeZone: true, email: true } });
    if (!user) throw ApiError.notFound("User not found", "USER_NOT_FOUND");
    const person = await db.person.findUnique({
        where: { userId: actor.userId },
        select: {
            phone: true,
            receiveReminders: true,
            receiveEmail: true,
            receiveWhatsApp: true,
            links: {
                where: activeGuardianLink,
                select: { id: true },
                take: 1,
            },
        },
    });

    return {
        // Values that stopped being supported (e.g. a removed locale) fall back to the default
        locale: isLocale(user.locale) ? user.locale : null,
        timeZone: isTimeZone(user.timeZone) ? user.timeZone : null,
        receiveReminders: person?.receiveReminders ?? true,
        ...(actor.via === "session" && {
            receiveEmail: person?.receiveEmail ?? !!user.email,
            receiveWhatsApp: person ? resolveWhatsAppPreference(person.receiveWhatsApp, person.phone, person.links.length > 0) : false,
        }),
        defaults: { locale: env.APP_DEFAULT_LOCALE, timeZone: env.APP_DEFAULT_TIMEZONE },
    };
}

export async function updatePreferences(actor: Actor, input: UpdatePreferencesInput): Promise<Preferences> {
    const { receiveReminders, receiveEmail, receiveWhatsApp, ...display } = input;
    if ((receiveEmail !== undefined || receiveWhatsApp !== undefined) && actor.via !== "session") {
        throw ApiError.forbidden("Notification channel preferences require a signed-in session", "SESSION_REQUIRED");
    }
    await db.$transaction(async (tx) => {
        await tx.user.update({ where: { id: actor.userId }, data: display, select: { id: true } });
        if (receiveReminders !== undefined || receiveEmail !== undefined || receiveWhatsApp !== undefined) {
            await tx.person.update({
                where: { userId: actor.userId },
                data: { receiveReminders, receiveEmail, receiveWhatsApp },
                select: { id: true },
            });
        }
    });
    await audit({ action: "user.preferences.update", userId: actor.userId, entity: "user", entityId: actor.userId, metadata: input });
    return getPreferences(actor);
}
