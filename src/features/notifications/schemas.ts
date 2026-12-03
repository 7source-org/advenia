import { z } from "zod";
import { paginatedSchema, paginationQuery } from "@/lib/api/pagination";

/** E-mail attempts before a delivery is recorded as failed: the first try and the queue's retries. */
export const MAX_DELIVERY_ATTEMPTS = 7;

/** "Ministry · Position", or the Ministry alone for its implicit Position: how a Notification names a place. */
export const assignmentRole = ({ ministry, position }: { ministry: string; position: string | null }) =>
    position ? `${ministry} · ${position}` : ministry;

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

/** Query of the signed-in person's Notifications: a page, optionally only the unread ones. */
export const myNotificationsQuery = paginationQuery.extend({
    unread: z.stringbool().optional(),
});
export type MyNotificationsQuery = z.infer<typeof myNotificationsQuery>;

/** One of the signed-in person's Notifications in the app, from any of their Churches. */
export const myNotificationSchema = z
    .object({
        id: z.string(),
        kind: notificationKindSchema,
        church: z.object({ id: z.string(), slug: z.string(), name: z.string() }),
        /** The Assignments it stated, as it stated them */
        assignments: z.array(notifiedAssignmentSchema),
        /** null = unread */
        readAt: z.date().nullable(),
        createdAt: z.date(),
    })
    .meta({ id: "MyNotification" });
export type MyNotification = z.infer<typeof myNotificationSchema>;

export const myNotificationsPageSchema = paginatedSchema(myNotificationSchema);
export const unreadNotificationsSchema = z.object({ unread: z.number().int() }).meta({ id: "UnreadNotifications" });
export const markedNotificationsSchema = z.object({ updated: z.number().int() }).meta({ id: "MarkedNotifications" });
