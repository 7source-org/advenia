import { Fragment, type ReactNode, useId } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { formatNotifiedDate } from "@/components/format-notified-date";
import { formatServiceHours } from "@/components/format-service-hours";
import { assignmentRole, whatsAppDeliveryReason } from "@/features/notifications/schemas";
import { consentChannelKind, type ChurchDataBlock, type PersonSwapAssignmentExport } from "@/features/privacy/schemas";
import { localeNames } from "@/i18n/config";
import { describeUnavailability } from "@/components/unavailability/describe-unavailability";
import type { UnavailabilityRecord } from "@/features/unavailability/schemas";

const HISTORY_ACTIONS = {
    "person.create": "personCreate",
    "person.update": "personUpdate",
    "person.guardian-update": "guardianUpdate",
    "person.deactivate": "personDeactivate",
    "person.reactivate": "personReactivate",
    "person.invite": "personInvite",
    "person.invite-cancel": "invitationCancel",
    "person.invite-decline": "invitationDecline",
    "person.login-link": "loginLink",
    "church.administrator-add": "administratorAdd",
    "church.administrator-remove": "administratorRemove",
    "church.administrator-self-name": "administratorSelfName",
    "ministry.person-add": "ministryPersonAdd",
    "ministry.person-remove": "ministryPersonRemove",
    "ministry.personPositionsUpdated": "ministryPersonPositionsUpdated",
    "ministry.leader-add": "ministryLeaderAdd",
    "ministry.leader-remove": "ministryLeaderRemove",
    "consent.request": "consentRequest",
    "consent.link-copy": "consentCopy",
    "consent.give": "consentGive",
    "consent.refuse": "consentRefuse",
    "consent.revoke": "consentRevoke",
    "person.export": "personExport",
    "link.remove": "linkRemove",
} as const;
const FIELD_LABELS = {
    name: "name",
    email: "email",
    phone: "phone",
    birthDate: "birthDate",
    language: "language",
    churchOffice: "churchOffice",
    guest: "badgeGuest",
    guestFrom: "guestFrom",
    notes: "notes",
    guardianName: "guardianName",
    guardianPhone: "guardianPhone",
    guardianEmail: "guardianEmail",
} as const;

function Facts({ rows }: { rows: [string, ReactNode][] }) {
    return (
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[minmax(8rem,auto)_1fr]">
            {rows.map(([label, value]) => (
                <Fragment key={label}>
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="min-w-0 break-words whitespace-pre-line">{value}</dd>
                </Fragment>
            ))}
        </dl>
    );
}
function Section({ title, children }: { title: string; children: ReactNode }) {
    const id = useId();
    return (
        <section className="space-y-3 border-t pt-5" aria-labelledby={id}>
            <h2 id={id} className="text-lg font-semibold">
                {title}
            </h2>
            {children}
        </section>
    );
}

/** Unavailabilities as an export holds them: each period and its reason, or the empty line. */
export function UnavailabilityRecords({ records }: { records: readonly UnavailabilityRecord[] }) {
    const t = useTranslations("PrivacyExport");
    const unavailabilityT = useTranslations("Unavailability");
    const format = useFormatter();
    if (!records.length) return <p>{t("emptyUnavailabilities")}</p>;
    return (
        <ul className="space-y-3 text-sm">
            {records.map((record) => (
                <li key={record.id} className="space-y-0.5">
                    <p className="font-medium">{describeUnavailability(format, unavailabilityT, record)}</p>
                    {record.reason && <p className="text-muted-foreground">{unavailabilityT("reasonLine", { reason: record.reason })}</p>}
                </li>
            ))}
        </ul>
    );
}

/** The same readable block is used on screen and on paper; no private metadata or request tokens enter the view. */
export function PrivacyDataBlock({ data }: { data: ChurchDataBlock }) {
    const t = useTranslations("PrivacyExport");
    const deliveryLog = useTranslations("DeliveryLog");
    const people = useTranslations("People");
    const consent = useTranslations("Consent");
    const schedules = useTranslations("Schedules");
    const services = useTranslations("Services");
    const swaps = useTranslations("Swaps");
    const format = useFormatter();
    const assignmentStatus = {
        pending: "assignmentPending",
        confirmed: "assignmentConfirmed",
        declined: "assignmentDeclined",
    } as const;
    const value = (text: string | null | undefined) => text ?? t("notProvided");
    const date = (date: Date | null | undefined) =>
        date ? format.dateTime(date, { dateStyle: "long", timeStyle: "short" }) : t("notProvided");
    const yes = (flag: boolean) => t(flag ? "yes" : "no");
    const deliveryError = (delivery: { channel: string; error: string | null }) => {
        const reason = delivery.channel === "whatsapp" ? whatsAppDeliveryReason.safeParse(delivery.error) : null;
        return reason?.success ? deliveryLog(`reasons.${reason.data}`) : delivery.error;
    };
    const actionLabel = (action: string) => {
        const key = HISTORY_ACTIONS[action as keyof typeof HISTORY_ACTIONS];
        return key ? t(`actions.${key}`) : action;
    };
    const fieldLabel = (field: string) => {
        const key = FIELD_LABELS[field as keyof typeof FIELD_LABELS];
        return key ? people(key) : field === "photo" ? t("photo") : field;
    };
    const channelKind = consentChannelKind(data.consent.channel);
    const invitationState = { pending: "invitationPending", expired: "invitationExpired", declined: "invitationDeclined" } as const;
    const swapAssignmentLine = (assignment: PersonSwapAssignmentExport) => (
        <p key={assignment.id} className="text-muted-foreground">
            {assignment.service.name}
            {assignment.service.status === "cancelled" && ` (${services("cancelled")})`}
            {" · "}
            {format.dateTime(new Date(`${assignment.service.localDate}T00:00:00Z`), {
                dateStyle: "long",
                timeZone: "UTC",
            })}
            {" · "}
            {formatServiceHours(format, services, assignment.service)}
            {" · "}
            {assignment.service.timeZone}
            {" · "}
            {assignment.position.name ?? schedules("implicitPosition")}
        </p>
    );
    return (
        <div className="flex flex-col gap-6">
            <Section title={t("identity")}>
                <Facts
                    rows={[
                        [people("name"), data.identity.name],
                        [people("email"), value(data.identity.email)],
                        [people("phone"), value(data.identity.phone)],
                        [
                            people("birthDate"),
                            data.identity.birthDate
                                ? format.dateTime(new Date(`${data.identity.birthDate}T00:00:00Z`), { dateStyle: "long", timeZone: "UTC" })
                                : t("notProvided"),
                        ],
                        [people("language"), data.identity.language ? localeNames[data.identity.language] : t("notProvided")],
                        [t("photo"), value(data.identity.photo)],
                    ]}
                />
            </Section>
            <Section title={t("link")}>
                <Facts
                    rows={[
                        [t("state"), t(data.link.active ? "active" : "inactive")],
                        [people("churchOffice"), value(data.link.churchOffice)],
                        [people("badgeGuest"), yes(data.link.guest)],
                        [people("guestFrom"), value(data.link.guestFrom)],
                        [people("minor"), yes(data.link.minor)],
                        [t("churchAdministrator"), yes(data.link.churchAdministrator)],
                        [t("linkedAt"), date(data.link.linkedAt)],
                        [t("deactivatedAt"), date(data.link.deactivatedAt)],
                        [t("cause"), data.link.deactivationCause ? t(`causes.${data.link.deactivationCause}`) : t("notProvided")],
                        [t("removalAt"), date(data.link.removalAt)],
                    ]}
                />
            </Section>
            <Section title={t("ministries")}>
                {data.ministries.length ? (
                    <ul className="space-y-2">
                        {data.ministries.map((ministry) => (
                            <li key={ministry.id}>
                                <span>{ministry.name}</span>
                                <span className="ml-2 text-muted-foreground">
                                    {[ministry.serving && t("serving"), ministry.leader && t("leader")].filter(Boolean).join(", ")}
                                </span>
                                {ministry.serving && (
                                    <p className="text-sm text-muted-foreground">
                                        {ministry.allPositions !== false
                                            ? t("ministryAnyPosition")
                                            : ministry.positions.length > 0
                                              ? t("ministryPositions", { positions: ministry.positions.join(", ") })
                                              : t("ministryNoActivePositions")}
                                    </p>
                                )}
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p>{t("notProvided")}</p>
                )}
            </Section>
            <Section title={t("assignments")}>
                {data.assignments.length ? (
                    <ul className="space-y-3 text-sm">
                        {data.assignments.map((assignment) => (
                            <li key={assignment.id} className="space-y-0.5">
                                <p className="font-medium">
                                    {assignment.service.name}
                                    {assignment.service.status === "cancelled" && (
                                        <span className="ml-2 text-muted-foreground">{services("cancelled")}</span>
                                    )}
                                </p>
                                <p className="text-muted-foreground">
                                    {format.dateTime(new Date(`${assignment.service.localDate}T00:00:00Z`), {
                                        dateStyle: "long",
                                        timeZone: "UTC",
                                    })}
                                    {" · "}
                                    {formatServiceHours(format, services, assignment.service)}
                                </p>
                                <p>
                                    {assignment.ministry.name}
                                    {" · "}
                                    {assignment.position.name ?? schedules("implicitPosition")}
                                    {" · "}
                                    {schedules(assignmentStatus[assignment.status])}
                                </p>
                                {assignment.confirmationDeadline && (
                                    <p className="text-muted-foreground">
                                        {schedules("confirmBy", {
                                            date: format.dateTime(new Date(`${assignment.confirmationDeadline}T00:00:00Z`), {
                                                dateStyle: "long",
                                                timeZone: "UTC",
                                            }),
                                        })}
                                    </p>
                                )}
                                {assignment.respondedAt && (
                                    <p className="text-muted-foreground">{t("respondedAt", { date: date(assignment.respondedAt) })}</p>
                                )}
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p>{t("emptyAssignments")}</p>
                )}
            </Section>
            <Section title={t("swaps")}>
                {data.swaps.length ? (
                    <ul className="space-y-3 text-sm">
                        {data.swaps.map((swap) => {
                            const counterpartLabel =
                                swap.counterpart ?? (swap.counterpartAwaitingConsent ? swaps("nameUnavailable") : swaps("removedPerson"));
                            return (
                                <li key={swap.id} className="space-y-0.5">
                                    <p className="font-medium">
                                        {swaps(`kind.${swap.kind}`)}
                                        {" · "}
                                        {swap.ministry.name}
                                        {" · "}
                                        {swaps(`status.${swap.status}`)}
                                    </p>
                                    <p>
                                        {t(`swapRoles.${swap.role}`)}
                                        {" · "}
                                        {t("swapWith", { name: counterpartLabel })}
                                    </p>
                                    {swapAssignmentLine(swap.requesterAssignment)}
                                    {swap.targetAssignment && swapAssignmentLine(swap.targetAssignment)}
                                    {swap.voidReason && <p className="text-muted-foreground">{swaps(`voidReason.${swap.voidReason}`)}</p>}
                                    {swap.reason && <p className="text-muted-foreground">{t("swapReason", { reason: swap.reason })}</p>}
                                    <p className="text-muted-foreground">
                                        {swaps("requestedAt", { when: date(swap.createdAt) })}
                                        {swap.resolvedAt && (
                                            <>
                                                {" · "}
                                                {swaps("resolvedAt", {
                                                    status: swaps(`status.${swap.status}`),
                                                    when: date(swap.resolvedAt),
                                                })}
                                            </>
                                        )}
                                    </p>
                                </li>
                            );
                        })}
                    </ul>
                ) : (
                    <p>{t("emptySwaps")}</p>
                )}
            </Section>
            <Section title={t("unavailabilities")}>
                <UnavailabilityRecords records={data.unavailabilities} />
            </Section>
            <Section title={t("consent")}>
                <Facts
                    rows={[
                        [t("state"), consent(`states.${data.consent.state}`)],
                        [t("date"), date(data.consent.date)],
                        [t("version"), data.consent.version ?? t("notProvided")],
                        [people("language"), data.consent.language ? localeNames[data.consent.language] : t("notProvided")],
                        [t("givenBy"), data.consent.givenBy ? consent(data.consent.givenBy) : t("notProvided")],
                        [t("channel"), channelKind ? consent(`channels.${channelKind}`) : t("notProvided")],
                        [t("sentAt"), date(data.consent.sentAt)],
                        [t("expiresAt"), date(data.consent.expiresAt)],
                    ]}
                />
            </Section>
            <Section title={t("guardian")}>
                {data.guardian ? (
                    <Facts
                        rows={[
                            [people("name"), data.guardian.name],
                            [people("phone"), value(data.guardian.phone)],
                            [people("email"), value(data.guardian.email)],
                        ]}
                    />
                ) : (
                    <p>{t("notProvided")}</p>
                )}
            </Section>
            <Section title={t("invitation")}>
                {data.invitation ? (
                    <Facts
                        rows={[
                            [t("state"), people(data.invitation.sentAt ? invitationState[data.invitation.state] : "invitationUnsent")],
                            [t("sentAt"), date(data.invitation.sentAt)],
                            [t("expiresAt"), date(data.invitation.expiresAt)],
                            [t("churchAdministrator"), yes(data.invitation.asChurchAdministrator)],
                        ]}
                    />
                ) : (
                    <p>{t("notProvided")}</p>
                )}
            </Section>
            <Section title={t("notes")}>
                <p className="whitespace-pre-line">{value(data.notes)}</p>
            </Section>
            <Section title={t("history")}>
                {data.history.length ? (
                    <ol className="space-y-4">
                        {data.history.map((entry, index) => (
                            <li key={index} className="space-y-1 text-sm">
                                <p>{date(entry.date)}</p>
                                <p className="font-medium">{actionLabel(entry.action)}</p>
                                <p>
                                    {entry.actor.kind === "you"
                                        ? t("actorYou")
                                        : entry.actor.kind === "removed"
                                          ? t("actorRemoved")
                                          : entry.actor.kind === "source"
                                            ? t("actorSource")
                                            : entry.actor.name}
                                </p>
                                {entry.fields.length > 0 && (
                                    <p className="text-muted-foreground">
                                        {t("fields", { fields: entry.fields.map(fieldLabel).join(", ") })}
                                    </p>
                                )}
                            </li>
                        ))}
                    </ol>
                ) : (
                    <p>{t("emptyHistory")}</p>
                )}
            </Section>
            <Section title={t("notifications")}>
                {data.notifications.length ? (
                    <ol className="space-y-4">
                        {data.notifications.map((notification) => (
                            <li key={notification.id} className="space-y-1 text-sm">
                                <p>{date(notification.createdAt)}</p>
                                <p className="font-medium">{deliveryLog(`kinds.${notification.kind}`)}</p>
                                {notification.assignments.map((item) => (
                                    <p key={`${item.assignmentId}:${item.change}`}>
                                        {item.service}
                                        {" · "}
                                        {formatNotifiedDate(format, item, { dateStyle: "long" }) ?? "—"}
                                        {" · "}
                                        {assignmentRole({
                                            ministry: item.ministry,
                                            position: item.position ?? schedules("implicitPosition"),
                                        })}
                                    </p>
                                ))}
                                {notification.summary && <p className="whitespace-pre-line">{notification.summary}</p>}
                                {notification.deliveries.length ? (
                                    <ul className="text-muted-foreground">
                                        {notification.deliveries.map((delivery, index) => (
                                            <li key={index}>
                                                {t(delivery.recipient === "guardian" ? "deliveryToGuardian" : "delivery", {
                                                    channel: deliveryLog(`channels.${delivery.channel}`),
                                                    status: deliveryLog(`statuses.${delivery.status}`),
                                                })}
                                                {delivery.address && ` · ${delivery.address}`}
                                                {delivery.error && ` · ${deliveryError(delivery)}`}
                                                {delivery.attempts.length > 0 && (
                                                    <ol aria-label={t("attempts")} className="ms-4 list-decimal">
                                                        {delivery.attempts.map((attempt) => (
                                                            <li key={`${attempt.provider}:${attempt.number}`}>
                                                                {t("attempt", {
                                                                    provider: t(`providers.${attempt.provider}`),
                                                                    date: date(attempt.createdAt),
                                                                    status: t(`attemptStatuses.${attempt.status}`),
                                                                })}
                                                            </li>
                                                        ))}
                                                    </ol>
                                                )}
                                            </li>
                                        ))}
                                    </ul>
                                ) : (
                                    <p className="text-muted-foreground">{t("noChannel")}</p>
                                )}
                            </li>
                        ))}
                    </ol>
                ) : (
                    <p>{t("emptyNotifications")}</p>
                )}
            </Section>
            <Section title={t("whatsAppAuthorizations")}>
                {data.whatsAppAuthorizations.length ? (
                    <ul className="space-y-3 text-sm">
                        {data.whatsAppAuthorizations.map((authorization) => (
                            <li key={authorization.recipient} className="space-y-0.5">
                                <p className="font-medium">
                                    {t(
                                        authorization.recipient === "guardian"
                                            ? "whatsAppAuthorizationGuardian"
                                            : "whatsAppAuthorizationPerson",
                                        {
                                            phone: authorization.phone,
                                        },
                                    )}
                                </p>
                                <p className="text-muted-foreground">
                                    {t("whatsAppAuthorizedBy", {
                                        grantedBy: t(`grantedBy.${authorization.grantedBy}`),
                                        date: date(authorization.authorizedAt),
                                    })}
                                </p>
                                {authorization.source && (
                                    <p className="text-muted-foreground">
                                        {t("whatsAppAuthorizationSource", { source: authorization.source })}
                                    </p>
                                )}
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p>{t("emptyWhatsAppAuthorizations")}</p>
                )}
            </Section>
            <Section title={t("assistant")}>
                {data.assistant ? (
                    <div className="space-y-1 text-sm">
                        <dl className="space-y-1">
                            <div>
                                <dt className="font-medium">{t("assistantAcceptance")}</dt>
                                <dd>
                                    {data.assistant.acceptedAt
                                        ? t("assistantAccepted", { date: date(data.assistant.acceptedAt) })
                                        : t("assistantNotAccepted")}
                                </dd>
                            </div>
                            <div>
                                <dt className="font-medium">{t("assistantPreferences")}</dt>
                                <dd className="whitespace-pre-wrap">{data.assistant.preferences ?? t("assistantNoPreferences")}</dd>
                            </div>
                        </dl>
                        {data.assistant.optOut && <p>{t("assistantOptOut")}</p>}
                        <p className="text-muted-foreground">{t("assistantConversationsPrivate")}</p>
                    </div>
                ) : (
                    <p>{t("emptyAssistant")}</p>
                )}
            </Section>
        </div>
    );
}
