import type { WelcomeSubject } from "@/features/welcome-phrases/schemas";
import type { NotificationContent, NotificationKind } from "./schemas";

type Stated = Pick<NotificationContent, "assignments" | "othersPending">;

const none = () => null;

/** Every kind states its case: only what asks for nothing and brings no bad news comes with Scripture. */
const SUBJECT_OF: Record<NotificationKind, (content: Stated) => WelcomeSubject | null> = {
    // As recorded when it was written: an answer given later changes nothing
    reminder: ({ assignments, othersPending }) =>
        !othersPending && assignments.length > 0 && assignments.every(({ status }) => status === "confirmed") ? "schedules" : null,
    swapAccepted: () => "swaps",
    assignments: none,
    declines: none,
    unavailabilityKept: none,
    deadlineReminder: none,
    consentRequest: none,
    consentConfirmation: none,
    privacyNotice: none,
    swapRequested: none,
    swapRefused: none,
    swapWithdrawn: none,
    swapVoided: none,
    swapCompleted: none,
    whatsappDisconnected: none,
    churchExportReady: none,
    assistantBudget: none,
};

/** The subject of the Welcome phrases that suits a Notification, or null when it carries none. */
export const welcomeSubjectOf = (kind: NotificationKind, content: Stated) => SUBJECT_OF[kind](content);
