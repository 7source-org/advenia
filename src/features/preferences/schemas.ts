import { z } from "zod";
import { locales } from "@/i18n/config";
import { isTimeZone } from "@/i18n/time-zone";

// Contract of the user's display preferences. null = follow the system defaults.
// Messages are English only: in the UI these values come from selects, never from free text.

export const channelPreferencesSchema = z.object({
    receiveEmail: z.boolean(),
    receiveWhatsApp: z.boolean(),
});
export type ChannelPreferences = z.infer<typeof channelPreferencesSchema>;

export const preferencesSchema = channelPreferencesSchema.extend({
    locale: z.enum(locales).nullable(),
    timeZone: z.string().refine(isTimeZone, "must be an IANA time zone, e.g. America/Sao_Paulo").nullable(),
    /** false = no reminders before Services and confirmation deadlines; essential Notifications still arrive */
    receiveReminders: z.boolean(),
});

/** PATCH semantics: only the fields sent are changed; send null to go back to the default. */
export const updatePreferencesSchema = preferencesSchema.partial();

export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;

export const preferencesResponseSchema = preferencesSchema.partial({ receiveEmail: true, receiveWhatsApp: true }).extend({
    /** What applies when a preference is null */
    defaults: z.object({ locale: z.enum(locales), timeZone: z.string() }),
});

export type Preferences = z.infer<typeof preferencesResponseSchema>;
