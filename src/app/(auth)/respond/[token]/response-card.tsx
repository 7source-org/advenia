"use client";
import { useTranslations } from "next-intl";
import { type ReactNode, useState, useTransition } from "react";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { assignmentRole } from "@/features/notifications/schemas";
import type { ResponseLink } from "@/features/response-links/schemas";
import type { AssignmentResponse } from "@/features/schedules/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { answerResponseLinkAction } from "./actions";

type ResponseCardProps = {
    token: string;
    initial: ResponseLink;
    /** The Service's day and hours, written out in the Person's language */
    when: string | null;
    /** The confirmation deadline date, written out; null = none */
    deadline: string | null;
    /** The Welcome phrase, shown with the thanks right after confirming and at no other time */
    welcome: ReactNode;
};

/** One Assignment answered from a Response link: its details, then Confirm or Decline (declining asks first). */
export function ResponseCard({ token, initial, when, deadline, welcome }: ResponseCardProps) {
    const t = useTranslations("ResponseLink");
    const call = useServerAction();
    const [view, setView] = useState(initial);
    const [answered, setAnswered] = useState<"confirmed" | "declined" | null>(null);
    const [declining, setDeclining] = useState(false);
    const [pending, start] = useTransition();
    const { assignment } = view;

    if (view.state === "noLongerApplies" || !assignment) {
        return (
            <Card className="w-full">
                <CardHeader>
                    <h1 className="type-title">{t("noLongerApplies")}</h1>
                </CardHeader>
                <CardContent>
                    <p>{t("noLongerAppliesBody")}</p>
                </CardContent>
            </Card>
        );
    }

    const answer = async (response: AssignmentResponse) => {
        const result = await call(answerResponseLinkAction, token, response, { publishedAt: assignment.publishedAt.toISOString() });
        if (!result.ok) return result;
        setView(result.data);
        setAnswered(result.data.assignment?.status === "declined" ? "declined" : "confirmed");
        return result;
    };
    const confirm = () =>
        start(async () => {
            const result = await answer("confirm");
            if (!result.ok) toastFailure(result);
        });
    const role = assignmentRole(assignment);

    return (
        <Card className="w-full">
            <CardHeader>
                <h1 className="type-title">{t("title")}</h1>
                <p>{t("intro", { name: view.person?.name ?? "", church: view.church?.name ?? "" })}</p>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
                {assignment.outdated && !answered && (
                    <p className="rounded-md border border-primary bg-secondary p-3 text-sm">{t("outdated")}</p>
                )}
                <dl className="flex flex-col gap-1 border-l-4 border-primary pl-3">
                    <dt className="sr-only">{t("when")}</dt>
                    <dd className="font-semibold">{when}</dd>
                    <dt className="sr-only">{t("service")}</dt>
                    <dd className="text-muted-foreground">{assignment.service}</dd>
                    <dt className="sr-only">{t("role")}</dt>
                    <dd className="text-muted-foreground">{role}</dd>
                </dl>
                <p className="flex items-center gap-2 text-sm">
                    <span>{t("statusLabel")}</span>
                    <Badge variant={assignment.status === "confirmed" ? "default" : "secondary"}>{t(`status.${assignment.status}`)}</Badge>
                </p>
                {answered ? (
                    <>
                        <p role="status">{t(answered)}</p>
                        {answered === "confirmed" && welcome}
                    </>
                ) : (
                    <>
                        {assignment.unavailable === "SCHEDULE_SERVICE_TIME_PENDING" && <p className="text-sm">{t("timePending")}</p>}
                        {deadline && assignment.status === "pending" && (
                            <p className="text-sm text-muted-foreground">
                                {assignment.overdue ? t("overdue", { date: deadline }) : t("deadline", { date: deadline })}
                            </p>
                        )}
                        {(assignment.canConfirm || assignment.canDecline) && (
                            <div className="flex gap-2">
                                {assignment.canConfirm && (
                                    <Button disabled={pending} onClick={confirm}>
                                        {t("confirm")}
                                    </Button>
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
                    </>
                )}
            </CardContent>
        </Card>
    );
}
