import type { ChurchImportFailure } from "@/features/church-transfer/schemas";
import type { RetentionWarningReceipt, DataProtectionContact } from "@/features/privacy/schemas";
import { createFormatter, createTranslator } from "next-intl";
import type { ReactElement } from "react";
import { ActionEmail } from "@/emails/action-email";
import { AssignmentsEmail } from "@/emails/assignments-email";
import {
    type AssignmentChange,
    type LeaderNotificationKind,
    type StoredNotifiedSwap,
    type SwapNotificationKind,
    assignmentRole,
    leaderCount,
} from "@/features/notifications/schemas";
import type { StandaloneVerse } from "@/features/welcome-phrases/schemas";
import type { Locale } from "@/i18n/config";
import { env } from "@/lib/env";
import { messagesFor } from "@/i18n/messages";

/** Props of each template. Add a template here + its texts in the "Emails" namespace of every locale. */
type PrivacyEmail = {
    minor?: boolean;
    name: string;
    church: string;
    url: string;
    privacyUrl: string;
    contact: DataProtectionContact | null;
};

/** One Assignment as a Notification states it (dates ISO 8601 UTC, shown in the Church's time zone). */
export type AssignmentEmailEntry = {
    service: string;
    ministry: string;
    /** null: the Ministry's implicit Position */
    position: string | null;
    startsAt: string | null;
    endsAt: string | null;
    /** Local calendar date fallback (`YYYY-MM-DD`) when hours are under time zone review */
    localDate?: string;
    timeZone: string;
    /** What happened to it (default: new) */
    change?: AssignmentChange;
    /** `changed`: the Position and hours told before */
    previous?: { position: string | null; startsAt: string | null; endsAt: string | null };
    /** `declined`, `kept`: whose it is; null once removed from the Church */
    person?: string | null;
    /** Where its Person confirms or declines without signing in */
    responseUrl?: string;
    /** Reminders: whether it still awaits the Person's confirmation */
    status?: "pending" | "confirmed";
};

/** A Ministry's note, as it read when the Notification was sent. */
type MinistryNote = { ministry: string; note: string };

/** `name`: the Person it is about; `guardian`: the copy sent to a minor's Guardian, which speaks of the minor. */
type AssignmentsEmailProps = {
    name: string;
    church: string;
    items: AssignmentEmailEntry[];
    url: string | null;
    guardian?: boolean;
    notes?: MinistryNote[];
};

/** A reminder before a Service (`days`) or before a confirmation deadline (`deadline`, YYYY-MM-DD). */
type ReminderEmailProps = AssignmentsEmailProps & { days?: number; deadline?: string; stopUrl: string; verse?: StandaloneVerse };

/** A Swap or Handover Notification (never carries the optional requester `reason`, links only to the app). */
type SwapEmailProps = {
    name: string;
    church: string;
    items: AssignmentEmailEntry[];
    swap: StoredNotifiedSwap;
    url: string | null;
    guardian?: boolean;
    verse?: StandaloneVerse;
};

export type EmailTemplates = {
    /** A Notification of new, changed, removed or cancelled Assignments */
    assignments: AssignmentsEmailProps;
    /**
     * To a Ministry's leaders (or the Church administrators): the Assignments people declined, and those kept over an
     * Unavailability in the same window
     */
    declines: AssignmentsEmailProps;
    /** To a Ministry's leaders (or the Church administrators): Assignments kept over an Unavailability, and no decline */
    unavailabilityKept: AssignmentsEmailProps;
    /** A reminder before a Service or a confirmation deadline, with a way to stop reminders */
    reminder: ReminderEmailProps;
    /** Immediate Swap or Handover transition Notifications */
    swapRequested: SwapEmailProps;
    swapAccepted: SwapEmailProps;
    swapRefused: SwapEmailProps;
    swapWithdrawn: SwapEmailProps;
    swapVoided: SwapEmailProps;
    swapCompleted: SwapEmailProps;
    "privacy-notice-changed": { church: string; summary: string; url: string; privacyUrl: string; contact: DataProtectionContact | null };
    "retention-warning": {
        church: string;
        count: number;
        url: string;
        privacyUrl: string;
        contact: DataProtectionContact | null;
        warning: RetentionWarningReceipt;
    };
    "consent-request": PrivacyEmail;
    "consent-confirmation": PrivacyEmail;
    "reset-password": { name: string; url: string };
    "verify-email": { name: string; url: string };
    /** To the old address: confirm the change before anything reaches the new one */
    "change-email-confirm": { name: string; newEmail: string; url: string };
    /** To the new address, once the old one confirmed: verifying it completes the change */
    "change-email-verify": { name: string; url: string };
    invite: { name: string; url: string; inviter: string };
    /** A Church's Invitation to a login: the same whether or not the address already has one */
    /** To a Church administrator: the Church's WhatsApp number disconnected after working */
    "whatsapp-disconnected": { church: string; url: string };
    /** To the Church administrator who requested it: the Church export's file is ready, until `expiresAt` (ISO 8601 UTC) */
    "church-export-ready": { church: string; url: string; expiresAt: string; timeZone: string };
    /** To the Instance administrator who imported it: the Church is here, deactivated */
    "church-imported": { church: string; url: string };
    /** To the Instance administrator who started it: the import failed and left nothing */
    "church-import-failed": { church: string; failure: ChurchImportFailure; url: string };
    /** To an Instance administrator: Meta refuses the shared WhatsApp credentials or account */
    "whatsapp-provider-incident": { url: string };
    "assistant-budget-alert": { church: string; event: "threshold" | "suspended" | "gap" | "knowledge"; percent?: number; url: string };
    "church-invite": {
        name: string;
        church: string;
        inviter: string;
        url: string;
        privacyUrl?: string;
        contact?: DataProtectionContact | null;
    };
};

export type EmailTemplate = keyof EmailTemplates;

type Rendered = { subject: string; element: ReactElement };

async function translator(locale: Locale) {
    const messages = await messagesFor(locale);
    return createTranslator({ locale, messages, namespace: "Emails" });
}

/** "Saturday, November 4 · 09:00–10:30" in the recipient's language and the Church's time zone. */
export function assignmentWhen(
    locale: Locale,
    { startsAt, endsAt, localDate, timeZone }: Pick<AssignmentEmailEntry, "startsAt" | "endsAt" | "localDate" | "timeZone">,
) {
    if (!startsAt || !endsAt) {
        if (!localDate) return "";
        const day = localDay(locale, localDate);
        return `${day.charAt(0).toLocaleUpperCase(locale)}${day.slice(1)}`;
    }
    const format = createFormatter({ locale, timeZone });
    const start = new Date(startsAt);
    const day = format.dateTime(start, { weekday: "long", day: "numeric", month: "long" });
    const hours = format.dateTimeRange(start, new Date(endsAt), { hour: "2-digit", minute: "2-digit" });
    return `${day.charAt(0).toLocaleUpperCase(locale)}${day.slice(1)} · ${hours}`;
}

/** "Saturday, November 4": a local calendar date in the recipient's language. */
function localDay(locale: Locale, date: string) {
    const day = createFormatter({ locale, timeZone: "UTC" }).dateTime(new Date(`${date}T12:00:00Z`), {
        weekday: "long",
        day: "numeric",
        month: "long",
    });
    return day;
}

/** Builds the subject and body of an e-mail in the recipient's language. */
export async function buildEmail<T extends EmailTemplate>(template: T, locale: Locale, props: EmailTemplates[T]): Promise<Rendered> {
    const t = await translator(locale);
    const app = env.NEXT_PUBLIC_APP_NAME;
    const footer = t("footer", { app });

    const notesOf = (notes: MinistryNote[] | undefined) => notes?.map(({ ministry, note }) => t("ministryNote", { ministry, note }));

    switch (template) {
        case "reminder": {
            const { name, church, items, url, guardian, notes, days, deadline, stopUrl, verse } = props as EmailTemplates["reminder"];
            const count = items.length;
            const deadlineDay = deadline ? localDay(locale, deadline) : "";
            const subject = deadline
                ? t("deadlineReminder.subject", { church, deadline: deadlineDay })
                : t("reminder.subject", { church, days: days ?? 1 });
            const heading = deadline ? t("deadlineReminder.heading") : t("reminder.heading", { days: days ?? 1 });
            const key = deadline ? "deadlineReminder" : "reminder";
            return {
                subject,
                element: (
                    <AssignmentsEmail
                        lang={locale}
                        preview={heading}
                        heading={heading}
                        intro={t(guardian ? `${key}.guardianBody` : `${key}.body`, { name, church, count, deadline: deadlineDay })}
                        items={items.map((item) => ({
                            when: assignmentWhen(locale, item),
                            service: item.service,
                            role: assignmentRole(item),
                            label: item.status ? t(`reminder.${item.status}`) : undefined,
                            response: item.responseUrl ? { label: t("assignmentChange.respond"), url: item.responseUrl } : undefined,
                        }))}
                        notes={notesOf(notes)}
                        button={url ? { label: t("assignments.button"), url } : undefined}
                        note={t("assignments.note")}
                        verse={verse}
                        stop={{ label: t("reminder.stop"), url: stopUrl }}
                        footer={t("reminder.footer", { church })}
                    />
                ),
            };
        }
        case "assignments": {
            const { name, church, items, url, guardian, notes } = props as EmailTemplates["assignments"];
            const onlyNew = items.every(({ change = "added" }) => change === "added");
            const key = onlyNew ? "assignments" : "assignmentsChanged";
            return {
                subject: t(`${key}.subject`, { church }),
                element: (
                    <AssignmentsEmail
                        lang={locale}
                        preview={t(`${key}.heading`)}
                        heading={t(`${key}.heading`)}
                        intro={t(guardian ? `${key}.guardianBody` : `${key}.body`, { name, church, count: items.length })}
                        items={items.map((item) => ({
                            when: assignmentWhen(locale, item),
                            service: item.service,
                            role: assignmentRole(item),
                            label: onlyNew ? undefined : t(`assignmentChange.${item.change ?? "added"}`),
                            before: item.previous
                                ? t("assignmentChange.before", {
                                      when: assignmentWhen(locale, { ...item, ...item.previous }),
                                      role: assignmentRole({ ministry: item.ministry, position: item.previous.position }),
                                  })
                                : undefined,
                            response: item.responseUrl ? { label: t("assignmentChange.respond"), url: item.responseUrl } : undefined,
                        }))}
                        notes={notesOf(notes)}
                        button={url ? { label: t("assignments.button"), url } : undefined}
                        note={t("assignments.note")}
                        footer={t("assignments.footer", { church })}
                    />
                ),
            };
        }
        case "declines":
        case "unavailabilityKept": {
            const { name, church, items, url, guardian } = props as EmailTemplates["declines"];
            const key: LeaderNotificationKind = template;
            const count = leaderCount(key, items);
            return {
                subject: t(`${key}.subject`, { church, count }),
                element: (
                    <AssignmentsEmail
                        lang={locale}
                        preview={t(`${key}.heading`, { count })}
                        heading={t(`${key}.heading`, { count })}
                        intro={t(guardian ? `${key}.guardianBody` : `${key}.body`, { name, church, count })}
                        items={items.map((item) => {
                            const person = item.person ?? t("declines.removedPerson");
                            return {
                                when: assignmentWhen(locale, item),
                                service: item.service,
                                role: assignmentRole(item),
                                // Never the Unavailability's reason
                                label:
                                    item.change === "kept"
                                        ? t("unavailabilityKept.person", { person, service: item.service })
                                        : t("declines.person", { person }),
                            };
                        })}
                        button={url ? { label: t("declines.button"), url } : undefined}
                        note={t("assignments.note")}
                        footer={t("declines.footer", { church })}
                    />
                ),
            };
        }
        case "swapRequested":
        case "swapAccepted":
        case "swapRefused":
        case "swapWithdrawn":
        case "swapVoided":
        case "swapCompleted": {
            const { name, church, items, swap, url, guardian, verse } = props as SwapEmailProps;
            const kind: SwapNotificationKind = template;
            const swapKind = swap.kind;
            const removedPerson = t("declines.removedPerson");
            const counterpart = swap.counterpart ?? removedPerson;
            const requester = swap.requester ?? removedPerson;
            const recipient = swap.recipient ?? removedPerson;
            const voidReasonText = swap.voidReason ? t(`swapVoidReason.${swap.voidReason}`) : "";

            const subject =
                kind === "swapAccepted" && swap.acceptedByMinor
                    ? t(`swapAcceptedMinor.${swapKind}.subject`, { church })
                    : t(`${kind}.${swapKind}.subject`, { church });
            const heading =
                kind === "swapAccepted" && swap.acceptedByMinor
                    ? t(`swapAcceptedMinor.${swapKind}.heading`)
                    : t(`${kind}.${swapKind}.heading`);
            const intro =
                kind === "swapAccepted" && swap.acceptedByMinor
                    ? t(`swapAcceptedMinor.${swapKind}.guardianBody`, { name, church, counterpart })
                    : t(guardian ? `${kind}.${swapKind}.guardianBody` : `${kind}.${swapKind}.body`, {
                          name,
                          church,
                          counterpart,
                          requester,
                          recipient,
                          ministry: swap.ministry,
                          reason: voidReasonText,
                      });

            const itemLabel = (index: number): string | undefined => {
                if (kind === "swapRequested" && swapKind === "swap") {
                    if (index === 0) return guardian ? t("swapItems.minorTakes", { name }) : t("swapItems.youTake");
                    return guardian ? t("swapItems.minorGives", { name }) : t("swapItems.youGive");
                }
                if (kind === "swapAccepted") {
                    if (swap.acceptedByMinor) {
                        if (index === 0) return t("swapItems.minorNewAssignment", { name });
                        return t("swapItems.replacedAssignment");
                    }
                    if (swapKind === "swap") {
                        if (index === 0) return t("swapItems.replacedAssignment");
                        return guardian ? t("swapItems.minorNewAssignment", { name }) : t("swapItems.yourNewAssignment");
                    }
                    return t("swapItems.handedOver");
                }
                if (kind === "swapCompleted") {
                    return t("swapItems.nowAssignedTo", { person: index === 0 ? recipient : requester });
                }
                return undefined;
            };

            return {
                subject,
                element: (
                    <AssignmentsEmail
                        lang={locale}
                        preview={heading}
                        heading={heading}
                        intro={intro}
                        items={items.map((item, index) => ({
                            when: assignmentWhen(locale, item),
                            service: item.service,
                            role: assignmentRole(item),
                            label: itemLabel(index),
                        }))}
                        button={url ? { label: t("swapButton.viewRequest"), url } : undefined}
                        note={t("assignments.note")}
                        verse={verse}
                        footer={kind === "swapCompleted" ? t("declines.footer", { church }) : t("assignments.footer", { church })}
                    />
                ),
            };
        }
        case "consent-request":
        case "consent-confirmation": {
            const { name, church, url, privacyUrl, contact, minor } = props as PrivacyEmail;
            const key = template === "consent-request" ? "consentRequest" : "consentConfirmation";
            return {
                subject: t(`${key}.subject`, { church }),
                element: (
                    <ActionEmail
                        lang={locale}
                        preview={t(`${key}.heading`)}
                        heading={t(`${key}.heading`)}
                        paragraphs={[t(minor ? `${key}.guardianBody` : `${key}.body`, { name, church })]}
                        buttonLabel={t(`${key}.button`)}
                        url={url}
                        note={t(`${key}.note`)}
                        footer={footer}
                        privacyFooter={{ label: t("privacyNotice"), url: privacyUrl, contact }}
                    />
                ),
            };
        }
        case "privacy-notice-changed": {
            const { church, summary, url, privacyUrl, contact } = props as EmailTemplates["privacy-notice-changed"];
            return {
                subject: t("privacyNoticeChanged.subject", { church }),
                element: (
                    <ActionEmail
                        lang={locale}
                        preview={t("privacyNoticeChanged.subject", { church })}
                        heading={t("privacyNoticeChanged.subject", { church })}
                        paragraphs={[summary, t("privacyNoticeChanged.body")]}
                        buttonLabel={t("privacyNoticeChanged.button")}
                        url={url}
                        footer={footer}
                        privacyFooter={{ label: t("privacyNotice"), url: privacyUrl, contact }}
                    />
                ),
            };
        }
        case "retention-warning": {
            const { church, count, url, privacyUrl, contact } = props as EmailTemplates["retention-warning"];
            return {
                subject: t("retentionWarning.subject", { church }),
                element: (
                    <ActionEmail
                        lang={locale}
                        preview={t("retentionWarning.subject", { church })}
                        heading={t("retentionWarning.subject", { church })}
                        paragraphs={[t("retentionWarning.body", { count, church })]}
                        buttonLabel={t("retentionWarning.button")}
                        url={url}
                        footer={footer}
                        privacyFooter={{ label: t("privacyNotice"), url: privacyUrl, contact }}
                    />
                ),
            };
        }
        case "reset-password": {
            const { name, url } = props as EmailTemplates["reset-password"];
            return {
                subject: t("resetPassword.subject", { app }),
                element: (
                    <ActionEmail
                        lang={locale}
                        preview={t("resetPassword.heading")}
                        heading={t("resetPassword.heading")}
                        paragraphs={[t("resetPassword.body", { name, app })]}
                        buttonLabel={t("resetPassword.button")}
                        url={url}
                        note={t("resetPassword.note")}
                        footer={footer}
                    />
                ),
            };
        }
        case "verify-email": {
            const { name, url } = props as EmailTemplates["verify-email"];
            return {
                subject: t("verifyEmail.subject", { app }),
                element: (
                    <ActionEmail
                        lang={locale}
                        preview={t("verifyEmail.heading")}
                        heading={t("verifyEmail.heading")}
                        paragraphs={[t("verifyEmail.body", { name, app })]}
                        buttonLabel={t("verifyEmail.button")}
                        url={url}
                        note={t("verifyEmail.note")}
                        footer={footer}
                    />
                ),
            };
        }
        case "change-email-confirm": {
            const { name, newEmail, url } = props as EmailTemplates["change-email-confirm"];
            return {
                subject: t("changeEmailConfirm.subject", { app }),
                element: (
                    <ActionEmail
                        lang={locale}
                        preview={t("changeEmailConfirm.heading")}
                        heading={t("changeEmailConfirm.heading")}
                        paragraphs={[t("changeEmailConfirm.body", { name, newEmail, app })]}
                        buttonLabel={t("changeEmailConfirm.button")}
                        url={url}
                        note={t("changeEmailConfirm.note")}
                        footer={footer}
                    />
                ),
            };
        }
        case "change-email-verify": {
            const { name, url } = props as EmailTemplates["change-email-verify"];
            return {
                subject: t("changeEmailVerify.subject", { app }),
                element: (
                    <ActionEmail
                        lang={locale}
                        preview={t("changeEmailVerify.heading")}
                        heading={t("changeEmailVerify.heading")}
                        paragraphs={[t("changeEmailVerify.body", { name, app })]}
                        buttonLabel={t("changeEmailVerify.button")}
                        url={url}
                        note={t("changeEmailVerify.note")}
                        footer={footer}
                    />
                ),
            };
        }
        case "invite": {
            const { name, url, inviter } = props as EmailTemplates["invite"];
            return {
                subject: t("invite.subject", { app }),
                element: (
                    <ActionEmail
                        lang={locale}
                        preview={t("invite.heading", { app })}
                        heading={t("invite.heading", { app })}
                        paragraphs={[t("invite.body", { name, inviter, app })]}
                        buttonLabel={t("invite.button")}
                        url={url}
                        note={t("invite.note")}
                        footer={footer}
                    />
                ),
            };
        }
        case "church-invite": {
            const { name, church, inviter, url, privacyUrl, contact } = props as EmailTemplates["church-invite"];
            return {
                subject: t("churchInvite.subject", { church, app }),
                element: (
                    <ActionEmail
                        lang={locale}
                        preview={t("churchInvite.heading", { church, app })}
                        heading={t("churchInvite.heading", { church, app })}
                        paragraphs={[t("churchInvite.body", { name, inviter, church, app })]}
                        buttonLabel={t("churchInvite.button")}
                        url={url}
                        note={t("churchInvite.note")}
                        footer={t("churchInvite.footer", { church, app })}
                        privacyFooter={privacyUrl ? { label: t("privacyNotice"), url: privacyUrl, contact: contact ?? null } : undefined}
                    />
                ),
            };
        }
        case "whatsapp-disconnected": {
            const { church, url } = props as EmailTemplates["whatsapp-disconnected"];
            return {
                subject: t("whatsappDisconnected.subject", { church }),
                element: (
                    <ActionEmail
                        lang={locale}
                        preview={t("whatsappDisconnected.subject", { church })}
                        heading={t("whatsappDisconnected.subject", { church })}
                        paragraphs={[t("whatsappDisconnected.body", { church })]}
                        buttonLabel={t("whatsappDisconnected.button")}
                        url={url}
                        footer={t("whatsappDisconnected.footer", { church, app })}
                    />
                ),
            };
        }
        case "church-imported": {
            const { church, url } = props as EmailTemplates["church-imported"];
            return {
                subject: t("churchImported.subject", { church }),
                element: (
                    <ActionEmail
                        lang={locale}
                        preview={t("churchImported.heading")}
                        heading={t("churchImported.heading")}
                        paragraphs={[t("churchImported.body", { church, app }), t("churchImported.check")]}
                        buttonLabel={t("churchImported.button")}
                        url={url}
                        footer={t("churchImported.footer", { church, app })}
                    />
                ),
            };
        }
        case "church-import-failed": {
            const { church, failure, url } = props as EmailTemplates["church-import-failed"];
            const tErrors = createTranslator({ locale, messages: await messagesFor(locale), namespace: "Errors.codes" });
            return {
                subject: t("churchImportFailed.subject", { church }),
                element: (
                    <ActionEmail
                        lang={locale}
                        preview={t("churchImportFailed.heading")}
                        heading={t("churchImportFailed.heading")}
                        paragraphs={[t("churchImportFailed.body", { church, app }), `${tErrors(failure)}.`]}
                        buttonLabel={t("churchImportFailed.button")}
                        url={url}
                        footer={t("churchImportFailed.footer", { church, app })}
                    />
                ),
            };
        }
        case "church-export-ready": {
            const { church, url, expiresAt, timeZone } = props as EmailTemplates["church-export-ready"];
            const until = createFormatter({ locale, timeZone }).dateTime(new Date(expiresAt), { dateStyle: "long", timeStyle: "short" });
            return {
                subject: t("churchExportReady.subject", { church }),
                element: (
                    <ActionEmail
                        lang={locale}
                        preview={t("churchExportReady.heading")}
                        heading={t("churchExportReady.heading")}
                        paragraphs={[t("churchExportReady.body", { church, until }), t("churchExportReady.password", { app })]}
                        buttonLabel={t("churchExportReady.button")}
                        url={url}
                        footer={t("churchExportReady.footer", { church, app })}
                    />
                ),
            };
        }
        case "assistant-budget-alert": {
            const { church, event, percent, url } = props as EmailTemplates["assistant-budget-alert"];
            const subject = t(`assistantBudget.${event}.subject`, { church });
            return {
                subject,
                element: (
                    <ActionEmail
                        lang={locale}
                        preview={subject}
                        heading={subject}
                        paragraphs={[t(`assistantBudget.${event}.body`, { church, percent: percent ?? 0 })]}
                        buttonLabel={t("assistantBudget.button")}
                        url={url}
                        footer={t("assistantBudget.footer", { church, app })}
                    />
                ),
            };
        }
        case "whatsapp-provider-incident": {
            const { url } = props as EmailTemplates["whatsapp-provider-incident"];
            return {
                subject: t("whatsappProviderIncident.subject", { app }),
                element: (
                    <ActionEmail
                        lang={locale}
                        preview={t("whatsappProviderIncident.subject", { app })}
                        heading={t("whatsappProviderIncident.subject", { app })}
                        paragraphs={[t("whatsappProviderIncident.body")]}
                        buttonLabel={t("whatsappProviderIncident.button")}
                        url={url}
                        footer={t("whatsappProviderIncident.footer", { app })}
                    />
                ),
            };
        }
        default:
            throw new Error(`Unknown e-mail template: ${template satisfies never}`);
    }
}
