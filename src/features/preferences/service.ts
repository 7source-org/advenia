import { isLocale } from "@/i18n/config";
import { isTimeZone } from "@/i18n/time-zone";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import type { Preferences, UpdatePreferencesInput } from "./schemas";

// Preferences of the actor: language and time zone (on the login), and whether they receive reminders (on their
// Person, Instance-wide). Used by the Settings page, the language switcher and GET/PATCH /api/v1/me/preferences.

export async function getPreferences(actor: Actor): Promise<Preferences> {
    const user = await db.user.findUnique({ where: { id: actor.userId }, select: { locale: true, timeZone: true } });
    if (!user) throw ApiError.notFound("User not found", "USER_NOT_FOUND");
    const person = await db.person.findUnique({ where: { userId: actor.userId }, select: { receiveReminders: true } });

    return {
        // Values that stopped being supported (e.g. a removed locale) fall back to the default
        locale: isLocale(user.locale) ? user.locale : null,
        timeZone: isTimeZone(user.timeZone) ? user.timeZone : null,
        receiveReminders: person?.receiveReminders ?? true,
        defaults: { locale: env.APP_DEFAULT_LOCALE, timeZone: env.APP_DEFAULT_TIMEZONE },
    };
}

export async function updatePreferences(actor: Actor, input: UpdatePreferencesInput): Promise<Preferences> {
    const { receiveReminders, ...display } = input;
    await db.$transaction(async (tx) => {
        await tx.user.update({ where: { id: actor.userId }, data: display, select: { id: true } });
        if (receiveReminders !== undefined)
            await tx.person.update({ where: { userId: actor.userId }, data: { receiveReminders }, select: { id: true } });
    });
    await audit({ action: "user.preferences.update", userId: actor.userId, entity: "user", entityId: actor.userId, metadata: input });
    return getPreferences(actor);
}
