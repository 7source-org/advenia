import { z } from "zod";
import { locales } from "@/i18n/config";
import { swapKindSchema, swapVoidReasonSchema } from "@/features/swaps/schemas";
import { WELCOME_SUBJECTS } from "@/features/welcome-phrases/schemas";
import { paginatedSchema, paginationQuery } from "@/lib/api/pagination";

/** E-mail attempts before a delivery is recorded as failed: the first try and the queue's retries. */
export const MAX_DELIVERY_ATTEMPTS = 7;

/** "Ministry · Position", or the Ministry alone for its implicit Position: how a Notification names a place. */
export const assignmentRole = ({ ministry, position }: { ministry: string; position: string | null }) =>
    position ? `${ministry} · ${position}` : ministry;

/**
 * Kinds of Notification: to the assigned Person (`assignments`), to the Ministry's leaders (`declines`, which also lists
 * the Assignments kept over an Unavailability in its window, and `unavailabilityKept` when there are only those),
 * reminders before a Service (`reminder`) and before a confirmation deadline (`deadlineReminder`), and about the
 * Person's Consent in a Church (`consentRequest`, `consentConfirmation`) or a change to its Privacy notice
 * (`privacyNotice`), and to a Church's administrators when its WhatsApp number disconnected after working
 * (`whatsappDisconnected`), and to the one who requested a Church export once its file is ready (`churchExportReady`). Every kind but the reminders is essential: turning reminders off never holds one back.
 */
export const NOTIFICATION_KINDS = [
    "assignments",
    "declines",
    "unavailabilityKept",
    "reminder",
    "deadlineReminder",
    "consentRequest",
    "consentConfirmation",
    "privacyNotice",
    "swapRequested",
    "swapAccepted",
    "swapRefused",
    "swapWithdrawn",
    "swapVoided",
    "swapCompleted",
    "whatsappDisconnected",
    "churchExportReady",
    "assistantBudget",
] as const;
export const notificationKindSchema = z.enum(NOTIFICATION_KINDS);
export type NotificationKind = z.infer<typeof notificationKindSchema>;

/** The Swap and Handover kinds: immediate, essential, never resendable. */
export const SWAP_NOTIFICATION_KINDS = [
    "swapRequested",
    "swapAccepted",
    "swapRefused",
    "swapWithdrawn",
    "swapVoided",
    "swapCompleted",
] as const;
export type SwapNotificationKind = (typeof SWAP_NOTIFICATION_KINDS)[number];
export const isSwapKind = (kind: NotificationKind): kind is SwapNotificationKind =>
    (SWAP_NOTIFICATION_KINDS as readonly string[]).includes(kind);

/** The reminder kinds: the only ones a Person may turn off. */
export const REMINDER_KINDS = ["reminder", "deadlineReminder"] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];
export const isReminderKind = (kind: NotificationKind): kind is ReminderKind => (REMINDER_KINDS as readonly string[]).includes(kind);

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
 * confirmation asked), removed from the Schedule (or the Schedule removed), its Service cancelled; or, to the
 * Ministry's leaders, declined, or kept by its Person over an Unavailability they declared.
 */
export const ASSIGNMENT_CHANGES = ["added", "changed", "removed", "cancelled", "declined", "kept"] as const;

export type AssignmentChange = (typeof ASSIGNMENT_CHANGES)[number];

/**
 * The kinds a Ministry's leaders receive about other people's Assignments, each with the change it is about: a
 * `declines` message may also list kept Assignments, an `unavailabilityKept` one lists only those.
 */
export const LEADER_KIND_CHANGE = { declines: "declined", unavailabilityKept: "kept" } as const satisfies Record<string, AssignmentChange>;
export type LeaderNotificationKind = keyof typeof LEADER_KIND_CHANGE;
export const LEADER_NOTIFICATION_KINDS = Object.keys(LEADER_KIND_CHANGE) as LeaderNotificationKind[];
export const isLeaderKind = (kind: string): kind is LeaderNotificationKind => Object.hasOwn(LEADER_KIND_CHANGE, kind);
/** How many Assignments a leader's message is about: its declines, or (alone) the kept ones. */
export const leaderCount = (kind: LeaderNotificationKind, items: readonly { change?: AssignmentChange }[]) =>
    items.filter(({ change }) => change === LEADER_KIND_CHANGE[kind]).length;

/** One Assignment as a Notification stated it: the Service's name and hours, its Ministry and Position. */
export const notifiedAssignmentSchema = z
    .object({
        assignmentId: z.string(),
        service: z.string(),
        ministry: z.string(),
        /** null: the Ministry's implicit Position (the Ministry itself) */
        position: z.string().nullable(),
        startsAt: z.iso.datetime().nullable(),
        endsAt: z.iso.datetime().nullable(),
        /** Local calendar date (`YYYY-MM-DD`), set as fallback when hours are under time zone review (`startsAt` is null) */
        localDate: z.string().optional(),
        /** IANA time zone the hours are shown in (the Service's) */
        timeZone: z.string(),
        /** What happened to it (earlier Notifications only stated new Assignments) */
        change: z.enum(ASSIGNMENT_CHANGES).default("added"),
        /** `changed`: the Position and hours told before */
        previous: z
            .object({ position: z.string().nullable(), startsAt: z.iso.datetime().nullable(), endsAt: z.iso.datetime().nullable() })
            .optional(),
        /** `declined`, `kept`: whose it is; null once they were removed from the Church ("Removed person") */
        person: z.string().nullable().optional(),
        /** Reminders: whether it still awaits the Person's confirmation (`pending`) or was confirmed */
        status: z.enum(["pending", "confirmed"]).optional(),
    })
    .meta({ id: "NotifiedAssignment" });
export type NotifiedAssignment = z.infer<typeof notifiedAssignmentSchema>;

/** Swap or Handover summary carried by Swap/Handover Notifications (never includes the optional `reason`). */
export const notifiedSwapSchema = z
    .object({
        requestId: z.string(),
        kind: swapKindSchema,
        ministry: z.string(),
        /** The other party's display name (`null` when removed from the Church) */
        counterpart: z.string().nullable().optional(),
        /** `swapCompleted` (to leaders): requester's display name (`null` when removed) */
        requester: z.string().nullable().optional(),
        /** `swapCompleted` (to leaders): recipient's display name (`null` when removed) */
        recipient: z.string().nullable().optional(),
        /** `swapVoided`: why the request became Void */
        voidReason: swapVoidReasonSchema.optional(),
    })
    .meta({ id: "NotifiedSwap" });
export type NotifiedSwap = z.infer<typeof notifiedSwapSchema>;

/** Stored form in `Notification.content.swap`: adds internal person ids for Removal anonymisation and minor-accepter copy flag. */
const storedNotifiedSwapSchema = notifiedSwapSchema.extend({
    counterpartPersonId: z.string().nullable().optional(),
    requesterPersonId: z.string().nullable().optional(),
    recipientPersonId: z.string().nullable().optional(),
    /** True on the Guardian-only `swapAccepted` copy sent when a minor accepts as recipient */
    acceptedByMinor: z.boolean().optional(),
});
export type StoredNotifiedSwap = z.infer<typeof storedNotifiedSwapSchema>;

/** The export a `churchExportReady` Notification is about. */
export const notifiedChurchExportSchema = z
    .object({ id: z.string(), /** Until when its file can be downloaded */ expiresAt: z.iso.datetime() })
    .meta({ id: "NotifiedChurchExport" });

/** Where an export's file is followed and downloaded. */
export const churchExportPath = (slug: string, exportId: string) => `/${slug}/settings?tab=export&export=${exportId}`;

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
    /** `reminder`: the Person had another Assignment in the Service to answer, one this reminder could not list yet */
    othersPending: z.boolean().optional(),
    /** `deadlineReminder`: the confirmation deadline date (YYYY-MM-DD) it reminds of */
    deadline: z.string().optional(),
    /** Swap and Handover kinds: structured payload (never carries `reason`) */
    swap: storedNotifiedSwapSchema.optional(),
    /** `churchExportReady`: the export whose file is ready */
    churchExport: notifiedChurchExportSchema.optional(),
    /** `assistantBudget`: what happened to the Church's monthly assistant budget (a threshold reached, a suspension, a reporting gap) */
    assistantBudget: z
        .object({ event: z.enum(["threshold", "suspended", "gap", "knowledge"]), percent: z.number().int().optional() })
        .optional(),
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
        /** Swap and Handover kinds: structured request payload; null otherwise */
        swap: notifiedSwapSchema.nullable(),
        /** `churchExportReady`: the export whose file is ready; null otherwise */
        churchExport: notifiedChurchExportSchema.nullable(),
        /** null = unread */
        readAt: z.date().nullable(),
        createdAt: z.date(),
    })
    .meta({ id: "MyNotification" });
export type MyNotification = z.infer<typeof myNotificationSchema>;

export const myNotificationsPageSchema = paginatedSchema(myNotificationSchema);
export const unreadNotificationsSchema = z.object({ unread: z.number().int() }).meta({ id: "UnreadNotifications" });
export const markedNotificationsSchema = z.object({ updated: z.number().int() }).meta({ id: "MarkedNotifications" });

/** The channels a Notification goes out on: e-mail, and the app for a login (stored directly: sent at once). */
export const NOTIFICATION_CHANNELS = ["email", "inApp", "whatsapp"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/** A delivery's state: waiting for the provider (or its retries), accepted by it, or failed after the last retry. */
export const DELIVERY_STATUSES = ["pending", "accepted", "sent", "failed", "unknown"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const WHATSAPP_DELIVERY_REASONS = [
    "ineligible",
    "providerUnavailable",
    "expired",
    "webhookUnavailable",
    "confirmationMissing",
    "rejected",
    "providerFailure",
    "providerChanged",
    "retryScheduled",
    "superseded",
    "templateMissing",
    "templateUnavailable",
    "templatePaused",
    "templateMarketing",
    "templateOriginChanged",
] as const;
export const whatsAppDeliveryReason = z.enum(WHATSAPP_DELIVERY_REASONS);

/** The kinds that state the recipient's own Assignments: the only ones a resend can repeat. */
export const RESENDABLE_KINDS = ["assignments", "reminder", "deadlineReminder"] as const;
export const isResendableKind = (kind: NotificationKind) => (RESENDABLE_KINDS as readonly string[]).includes(kind);

/** Query of a Church's Delivery log: a page, newest first, filtered by period, status and Ministry. */
export const deliveryLogQuery = paginationQuery.extend({
    /** From this instant on (inclusive) */
    from: z.coerce.date().optional(),
    /** Before this instant */
    to: z.coerce.date().optional(),
    status: z.enum(DELIVERY_STATUSES).optional(),
    /** Only entries stating an Assignment of this Ministry */
    ministryId: z.uuid().optional(),
});
export type DeliveryLogQuery = z.infer<typeof deliveryLogQuery>;

export const resendDeliveryReason = z.enum(["resendUnavailable", "resendRejected"]);

export const emailDeliveryStatusSchema = z.enum(["accepted", "delivered", "failed"]);

/** One entry of the Delivery log: one Notification on one channel, to one recipient. */
export const deliveryLogEntrySchema = z
    .object({
        /** The delivery's id (resend it with `POST .../delivery-log/{id}/resend`) */
        id: z.string(),
        notificationId: z.string(),
        kind: notificationKindSchema,
        channel: z.enum(NOTIFICATION_CHANNELS),
        status: z.enum(DELIVERY_STATUSES),
        /** The provider's error of a failed (or retrying) e-mail */
        error: z.string().nullable(),
        recipient: z.object({
            /** The Person it was for; null once they were removed from the Church ("Removed person") */
            personId: z.string().nullable(),
            /** Their current name; null once removed */
            name: z.string().nullable(),
            /** The Person, or a minor's Guardian (a copy) */
            kind: z.enum(["person", "guardian"]),
            /**
             * The e-mail it went to: only to those who read people's contacts (Church administrators, the Instance
             * administrator); null in the app and once the Person was removed
             */
            address: z.string().nullable(),
        }),
        /** The Ministries of the Assignments it stated that the reader may see */
        ministries: z.array(z.object({ id: z.string(), name: z.string() })),
        /** The Assignments it stated that the reader may see (a leader: only their Ministries'), as it stated them */
        assignments: z.array(notifiedAssignmentSchema),
        /** Whether the reader may resend it: their own kinds of Assignment Notification, to a Person still in the Church */
        canResend: z.boolean(),
        createdAt: z.date(),
        sentAt: z.date().nullable(),
        /** Resend's outcome, independent of the Advenia send status. Null when no confirmation applies yet. */
        emailDeliveryStatus: emailDeliveryStatusSchema.nullable(),
        emailDeliveryStatusAt: z.date().nullable(),
    })
    .meta({ id: "DeliveryLogEntry" });
export type DeliveryLogEntry = z.infer<typeof deliveryLogEntrySchema>;

export const deliveryLogPageSchema = paginatedSchema(deliveryLogEntrySchema);
export const resendResultSchema = z
    .object({ resent: z.number().int().describe("How many Assignments the new Notification states") })
    .meta({ id: "ResendResult" });
export type ResendResult = z.infer<typeof resendResultSchema>;

/**
 * What a Meta template button opens on this Instance, by the token it carries: the grouped details of the Notification
 * as sent to that recipient (each Assignment with its Response link token, answered through `/response-links`), or the
 * page the message stands for (a Consent request by its token, or a login's own Church page, which needs signing in).
 */
export const whatsAppActionSchema = z
    .discriminatedUnion("type", [
        z.object({
            type: z.literal("details"),
            /** The language the Notification was written in */
            language: z.enum(locales),
            kind: notificationKindSchema,
            church: z.object({ name: z.string() }),
            /** The Person it is about, as named now */
            person: z.object({ name: z.string() }),
            /** Whether it went to the minor's Guardian (who answers for the minor) */
            guardian: z.boolean(),
            assignments: z.array(
                notifiedAssignmentSchema.extend({
                    /** The Response link token for this Assignment (`/api/v1/response-links/{token}`); null: nothing to answer */
                    responseToken: z.string().nullable(),
                }),
            ),
            notes: z.array(z.object({ ministry: z.string(), note: z.string() })),
            /** `reminder`: how many days before the Service; null otherwise */
            days: z.number().int().nullable(),
            /** `deadlineReminder`: the confirmation deadline date (YYYY-MM-DD); null otherwise */
            deadline: z.string().nullable(),
            /** Turns this recipient's WhatsApp off (`/api/v1/whatsapp-opt-out/{token}`) */
            optOutToken: z.string(),
            /** The subject of the Welcome phrase its page shows (`GET /api/v1/welcome-phrases`); null: none */
            welcomeSubject: z.enum(WELCOME_SUBJECTS).nullable(),
            createdAt: z.date(),
        }),
        z.object({ type: z.literal("consent"), /** The Consent request's token (`/api/v1/consent/{token}`) */ consentToken: z.string() }),
        z.object({ type: z.literal("church"), /** The signed-in person's own Church page (My Churches) */ churchId: z.string() }),
    ])
    .meta({ id: "WhatsAppAction" });
export type WhatsAppAction = z.infer<typeof whatsAppActionSchema>;

/** One Notification a Person was sent, as their data exports hold it: what it said and how each channel went. */
/**
 * Where a WhatsApp attempt stands with its provider: `unknown` until the provider answers, `rejected` when it refused the
 * submission, then `accepted`, `sent` (delivered) or `failed` as it reports.
 */
export const whatsAppAttemptStatusSchema = z.enum(["unknown", "accepted", "sent", "failed", "rejected"]);
export type WhatsAppAttemptStatus = z.infer<typeof whatsAppAttemptStatusSchema>;

export const personNotificationExportSchema = z
    .object({
        id: z.string(),
        kind: notificationKindSchema,
        createdAt: z.date(),
        /** Read in the app (false without a login) */
        read: z.boolean(),
        /** The Assignments it stated, as it stated them */
        assignments: z.array(notifiedAssignmentSchema),
        /** `privacyNotice`: the Church's summary of what changed */
        summary: z.string().nullable(),
        /** One per channel and recipient (none: it reached no channel) */
        deliveries: z.array(
            z.object({
                channel: z.enum(NOTIFICATION_CHANNELS),
                recipient: z.enum(["person", "guardian"]),
                address: z.string().nullable(),
                status: z.enum(DELIVERY_STATUSES),
                error: z.string().nullable(),
                createdAt: z.date(),
                sentAt: z.date().nullable(),
                /** WhatsApp: each submission to the provider, oldest first (none for other channels) */
                attempts: z.array(
                    z.object({
                        provider: z.enum(["evolution", "meta"]),
                        number: z.number().int(),
                        status: whatsAppAttemptStatusSchema,
                        createdAt: z.date(),
                        updatedAt: z.date(),
                    }),
                ),
            }),
        ),
    })
    .meta({ id: "PersonNotificationExport" });
export type PersonNotificationExport = z.infer<typeof personNotificationExportSchema>;

export const upcomingRemindersSchema = z
    .object({
        asOf: z.iso.datetime(),
        through: z.iso.datetime(),
        complete: z.literal(true),
        reminders: z.array(
            z.object({
                id: z
                    .string()
                    .describe("Stable for this Person, Service and reminder occurrence, even when the listed Assignments change."),
                dueAt: z.iso.datetime(),
                kind: z.enum(REMINDER_KINDS),
                days: z.int().positive().nullable().describe("Service lead time in local days, otherwise null."),
                deadline: z.iso.date().nullable().describe("Confirmation deadline in the Service time zone, otherwise null."),
                church: z.object({ id: z.string(), name: z.string(), slug: z.string() }),
                service: z.object({
                    id: z.string(),
                    name: z.string(),
                    startsAt: z.iso.datetime(),
                    endsAt: z.iso.datetime(),
                    timeZone: z.string(),
                }),
                assignments: z.array(
                    z.object({
                        assignmentId: z.string(),
                        ministryId: z.string(),
                        ministry: z.string(),
                        position: z.string().nullable(),
                        status: z.enum(["pending", "confirmed"]),
                    }),
                ),
            }),
        ),
    })
    .meta({ id: "UpcomingReminders" });
export type UpcomingReminders = z.infer<typeof upcomingRemindersSchema>;
