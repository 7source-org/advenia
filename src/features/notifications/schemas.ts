import { z } from "zod";

/** Kinds of Notification this slice sends; later slices add theirs. */
export const NOTIFICATION_KINDS = ["assignments"] as const;
export const notificationKindSchema = z.enum(NOTIFICATION_KINDS);
export type NotificationKind = z.infer<typeof notificationKindSchema>;

/** One Assignment as a Notification stated it: the Service's name and hours, its Ministry and Position. */
export const notifiedAssignmentSchema = z
    .object({
        assignmentId: z.string(),
        service: z.string(),
        ministry: z.string(),
        /** null: the Ministry's implicit Position (the Ministry itself) */
        position: z.string().nullable(),
        startsAt: z.iso.datetime(),
        endsAt: z.iso.datetime(),
        /** IANA time zone the hours are shown in (the Service's) */
        timeZone: z.string(),
    })
    .meta({ id: "NotifiedAssignment" });
export type NotifiedAssignment = z.infer<typeof notifiedAssignmentSchema>;

/** What a Notification said, as stored with it (`Notification.content`). */
export const notificationContentSchema = z.object({
    church: z.object({ name: z.string(), slug: z.string() }),
    assignments: z.array(notifiedAssignmentSchema),
});
export type NotificationContent = z.infer<typeof notificationContentSchema>;
