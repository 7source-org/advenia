// What the browser needs to know of Notifications without their schemas, and so without Zod; `schemas.ts` re-exports it.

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
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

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

/** Where an export's file is followed and downloaded. */
export const churchExportPath = (slug: string, exportId: string) => `/${slug}/settings?tab=export&export=${exportId}`;
