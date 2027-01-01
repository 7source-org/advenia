"use client";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useState, useTransition } from "react";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PendingButton } from "@/components/pending-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { assignmentRole } from "@/features/notifications/kinds";
import type { ResponseLink } from "@/features/response-links/schemas";
import type { AssignmentResponse } from "@/features/schedules/schemas";
import type { ConfirmResult } from "@/hooks/use-confirm";
import { useServerAction } from "@/hooks/use-server-action";
import { AccessCard, LinkUnavailable } from "../../access-card";
import { AccessResult, ContentChanged } from "../../access-result";
import { answerResponseLinkAction } from "./actions";

type ResponseCardProps = {
    token: string;
    /** The Assignment as the page last read it */
    view: ResponseLink;
    /** The Service's day and hours, written out in the page's language */
    when: string | null;
    /** The confirmation deadline date, written out; null = none */
    deadline: string | null;
    /** The Welcome phrase, shown with the thanks right after confirming and at no other time */
    welcome: ReactNode;
};

/** The refusals that mean the page is older than the Assignment: published again, declined, closed for now or gone. */
const CHANGED_MEANWHILE = [
    "SCHEDULE_PUBLICATION_CHANGED",
    "SCHEDULE_ASSIGNMENT_DECLINED",
    "SCHEDULE_SERVICE_TIME_PENDING",
    "SCHEDULE_SERVICE_ENDED",
    "SCHEDULE_SERVICE_CANCELLED",
    "RESPONSE_LINK_NO_LONGER_APPLIES",
];

/** What the person had on the page when they answered, and why the answer was refused */
type Refused = { attempt: number; locale: string; code: string; error: string; before: Details };
type Details = { when: string | null; service: string; role: string; deadline: string | null };

/** One Assignment answered from a Response link: its details, then Confirm or Decline (declining asks first). */
export function ResponseCard({ token, view, when, deadline, welcome }: ResponseCardProps) {
    const t = useTranslations("ResponseLink");
    const call = useServerAction();
    const router = useRouter();
    const [answered, setAnswered] = useState<ResponseLink | null>(null);
    const [lastRefused, setRefused] = useState<Refused | null>(null);
    const [declining, setDeclining] = useState(false);
    const [pending, start] = useTransition();
    const locale = useLocale();
    // Written in the language the page had: once another is chosen, it no longer compares
    const refused = lastRefused?.locale === locale ? lastRefused : null;
    const { assignment } = answered ?? view;

    if (!assignment) {
        const Gone = refused || answered ? AccessResult : LinkUnavailable;
        return <Gone title={t("noLongerApplies")} description={t("noLongerAppliesBody")} />;
    }

    const details: Details = { when, service: assignment.service, role: assignmentRole(assignment), deadline };

    if (answered) {
        const declined = assignment.status === "declined";
        return (
            <AccessResult title={t(declined ? "declined" : "confirmed")} description={declined ? t("declinedNext") : undefined}>
                <AssignmentDetails {...details} />
                {!declined && welcome}
            </AccessResult>
        );
    }

    const answer = async (response: AssignmentResponse): Promise<ConfirmResult> => {
        const result = await call(answerResponseLinkAction, token, response, { publishedAt: assignment.publishedAt.toISOString() });
        if (result.ok) setAnswered(result.data);
        if (result.ok || !result.code || !CHANGED_MEANWHILE.includes(result.code)) return result;
        const { code, error } = result;
        setDeclining(false);
        // The new content and what is said of it appear together
        start(() => {
            setRefused((last) => ({ attempt: (last?.attempt ?? 0) + 1, locale, code, error, before: details }));
            // eslint-disable-next-line advenia/refresh-with-reason -- a refused action revalidates nothing
            router.refresh();
        });
        return { ok: false };
    };
    const confirm = () =>
        start(async () => {
            const result = await answer("confirm");
            if (!result.ok && result.error) toastFailure(result);
        });

    return (
        <AccessCard title={t("title")} description={t("intro", { name: view.person?.name ?? "", church: view.church?.name ?? "" })}>
            {assignment.outdated && !refused && (
                <p className="rounded-md border border-primary bg-secondary p-3 text-base">{t("outdated")}</p>
            )}
            <AssignmentDetails {...details} />
            <p className="flex items-center gap-2 text-base">
                <span>{t("statusLabel")}</span>
                <Badge variant={assignment.status === "confirmed" ? "default" : "secondary"}>{t(`status.${assignment.status}`)}</Badge>
            </p>
            {assignment.unavailable === "SCHEDULE_SERVICE_TIME_PENDING" && <p className="text-base">{t("timePending")}</p>}
            {deadline && assignment.status === "pending" && (
                <p className="text-sm text-muted-foreground">
                    {assignment.overdue ? t("overdue", { date: deadline }) : t("deadline", { date: deadline })}
                </p>
            )}
            {refused && (
                <ContentChanged key={refused.attempt}>
                    {refused.code === "SCHEDULE_PUBLICATION_CHANGED" ? (
                        <WhatChanged before={refused.before} now={details} />
                    ) : (
                        <p>{refused.error}</p>
                    )}
                </ContentChanged>
            )}
            {(assignment.canConfirm || assignment.canDecline) && (
                <div className="flex gap-2">
                    {assignment.canConfirm && (
                        <PendingButton pending={pending} onClick={confirm}>
                            {t("confirm")}
                        </PendingButton>
                    )}
                    {assignment.canDecline && (
                        <Button variant="outline" disabled={pending} onClick={() => setDeclining(true)}>
                            {t("decline")}
                        </Button>
                    )}
                </div>
            )}
            <ConfirmDialog
                open={declining}
                onOpenChange={setDeclining}
                title={t("declineTitle")}
                description={t("declineDescription")}
                confirmLabel={t("decline")}
                destructive
                onConfirm={() => answer("decline")}
            />
        </AccessCard>
    );
}

function AssignmentDetails({ when, service, role }: Details) {
    const t = useTranslations("ResponseLink");
    return (
        <dl className="flex flex-col gap-1 border-l-4 border-primary pl-3 break-words">
            <dt className="sr-only">{t("when")}</dt>
            <dd className="font-semibold">{when}</dd>
            <dt className="sr-only">{t("service")}</dt>
            <dd className="text-muted-foreground">{service}</dd>
            <dt className="sr-only">{t("role")}</dt>
            <dd className="text-muted-foreground">{role}</dd>
        </dl>
    );
}

/** The Schedule was published again: what is not as the person had it on the page. */
function WhatChanged({ before, now }: { before: Details; now: Details }) {
    const t = useTranslations("ResponseLink");
    const labels = { when: t("when"), service: t("service"), role: t("role"), deadline: t("deadlineLabel") };
    const changed = (["when", "service", "role", "deadline"] as const).filter((key) => before[key] !== now[key]);
    return (
        <>
            <p>{t("changed")}</p>
            {changed.length === 0 ? (
                <p>{t("changedElsewhere")}</p>
            ) : (
                <ul className="flex flex-col gap-1">
                    {changed.map((key) => (
                        <li key={key}>
                            {t("changedDetail", {
                                label: labels[key],
                                now: now[key] ?? t("noDeadline"),
                                before: before[key] ?? t("noDeadline"),
                            })}
                        </li>
                    ))}
                </ul>
            )}
        </>
    );
}
