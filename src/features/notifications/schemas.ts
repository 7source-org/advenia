import { z } from "zod";
import { paginatedSchema, paginationQuery } from "@/lib/api/pagination";

/** E-mail attempts before a delivery is recorded as failed: the first try and the queue's retries. */
export const MAX_DELIVERY_ATTEMPTS = 7;

/** "Ministry · Position", or the Ministry alone for its implicit Position: how a Notification names a place. */
export const assignmentRole = ({ ministry, position }: { ministry: string; position: string | null }) =>
    position ? `${ministry} · ${position}` : ministry;

/**
 * Kinds of Notification: to the assigned Person (`assignments`), to the Ministry's leaders (`declines`), reminders before
 * a Service (`reminder`) and before a confirmation deadline (`deadlineReminder`), and about the Person's Consent in a
 * Church (`consentRequest`, `consentConfirmation`) or a change to its Privacy notice (`privacyNotice`). Every kind but
 * the reminders is essential: turning reminders off never holds one back.
 */
export const NOTIFICATION_KINDS = [
    "assignments",
    "declines",
    "reminder",
    "deadlineReminder",
    "consentRequest",
    "consentConfirmation",
    "privacyNotice",
] as const;
export const notificationKindSchema = z.enum(NOTIFICATION_KINDS);
export type NotificationKind = z.infer<typeof notificationKindSchema>;

/** The reminder kinds: the only ones a Person may turn off. */
export const REMINDER_KINDS = ["reminder", "deadlineReminder"] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];
export const isReminderKind = (kind: NotificationKind): kind is ReminderKind => (REMINDER_KINDS as readonly string[]).includes(kind);

/** Reminder days of a Church: up to 3 distinct whole numbers from 1 to 30 (empty: no reminders). */
export const REMINDER_DAYS_MAX = 30;
export const REMINDER_DAYS_MAX_COUNT = 3;
export const DEFAULT_REMINDER_DAYS = [7, 1];

/** The Consent and Privacy notice kinds: sent at once, one per Person, never grouped. */
export const PRIVACY_NOTIFICATION_KINDS = ["consentRequest", "consentConfirmation", "privacyNotice"] as const;
export type PrivacyNotificationKind = (typeof PRIVACY_NOTIFICATION_KINDS)[number];
export const isPrivacyKind = (kind: NotificationKind): kind is PrivacyNotificationKind =>
    (PRIVACY_NOTIFICATION_KINDS as readonly string[]).includes(kind);

/** Where a person manages their standing in a Church ("My Churches"): Consent and Privacy notice items open it. */
export const myChurchPath = (churchId: string) => `/settings/churches/${churchId}`;

/** Who a delivery went to: the Person, or a minor's Guardian (a copy, which never counts as reaching the Person). */
export type NotificationRecipient = "person" | "guardian";

/**
 * What happened to an Assignment, against what its Person was last told: new to them, changed (Position, hours, or a new
 * confirmation asked), removed from the Schedule (or the Schedule removed), its Service cancelled, or declined (to
 * the Ministry's leaders).
 */
export const ASSIGNMENT_CHANGES = ["added", "changed", "removed", "cancelled", "declined"] as const;
export type AssignmentChange = (typeof ASSIGNMENT_CHANGES)[number];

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
        /** What happened to it (earlier Notifications only stated new Assignments) */
        change: z.enum(ASSIGNMENT_CHANGES).default("added"),
        /** `changed`: the Position and hours told before */
        previous: z.object({ position: z.string().nullable(), startsAt: z.iso.datetime(), endsAt: z.iso.datetime() }).optional(),
        /** `declined`: who declined it */
        person: z.string().optional(),
        /** Reminders: whether it still awaits the Person's confirmation (`pending`) or was confirmed */
        status: z.enum(["pending", "confirmed"]).optional(),
    })
    .meta({ id: "NotifiedAssignment" });
export type NotifiedAssignment = z.infer<typeof notifiedAssignmentSchema>;

/** What a Notification said, as stored with it (`Notification.content`). */
export const notificationContentSchema = z.object({
    church: z.object({ name: z.string(), slug: z.string() }),
    /** None in the Consent and Privacy notice kinds */
    assignments: z.array(notifiedAssignmentSchema).default([]),
    /** Consent kinds: the Person is a minor, whose Guardian holds their Consent */
    minor: z.boolean().optional(),
    /** `privacyNotice`: the Church's summary of what changed */
    summary: z.string().optional(),
    /** The notes of the Ministries it states (as they read when it was sent) */
    notes: z.array(z.object({ ministry: z.string(), note: z.string() })).optional(),
    /** `reminder`: how many days before the Service it was due */
    days: z.number().int().optional(),
    /** `deadlineReminder`: the confirmation deadline date (YYYY-MM-DD) it reminds of */
    deadline: z.string().optional(),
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
        /** The Assignments it stated, as it stated them (none in the Consent and Privacy notice kinds) */
        assignments: z.array(notifiedAssignmentSchema),
        /** `privacyNotice`: the Church's summary of what changed; null otherwise */
        summary: z.string().nullable(),
        /** The notes of the Ministries it states, as they read when it was sent */
        notes: z.array(z.object({ ministry: z.string(), note: z.string() })),
        /** `reminder`: how many days before the Service; null otherwise */
        days: z.number().int().nullable(),
        /** `deadlineReminder`: the confirmation deadline date (YYYY-MM-DD); null otherwise */
        deadline: z.string().nullable(),
        /** null = unread */
        readAt: z.date().nullable(),
        createdAt: z.date(),
    })
    .meta({ id: "MyNotification" });
export type MyNotification = z.infer<typeof myNotificationSchema>;

export const myNotificationsPageSchema = paginatedSchema(myNotificationSchema);
export const unreadNotificationsSchema = z.object({ unread: z.number().int() }).meta({ id: "UnreadNotifications" });
export const markedNotificationsSchema = z.object({ updated: z.number().int() }).meta({ id: "MarkedNotifications" });
