import { z } from "zod";
import { locales } from "@/i18n/config";

/** What a "stop reminders" link shows: whose reminders, and whether they are still on. */
export const stopRemindersSchema = z
    .object({
        /** The language the page is written in: the Person's, else their Church's */
        language: z.enum(locales),
        person: z.object({ name: z.string() }),
        /** false once reminders are off (essential Notifications still arrive) */
        receiveReminders: z.boolean(),
    })
    .meta({ id: "StopReminders" });
export type StopReminders = z.infer<typeof stopRemindersSchema>;
