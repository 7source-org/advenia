import { ArrowLeftRightIcon, ClockIcon, ForwardIcon, InfoIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { SwapRequestDetail, SwapStatus } from "@/features/swaps/schemas";
import { toOwnConflict } from "../schedules/own-conflict";
import { SwapAnswerActions } from "./swap-answer-actions";
import { SwapBeforeAfter } from "./swap-before-after";
import { ConflictWarningCallout, usePartyName } from "./swap-text";

const STATUS_BADGES: Record<SwapStatus, "default" | "secondary" | "destructive" | "outline"> = {
    pending: "secondary",
    accepted: "default",
    refused: "destructive",
    withdrawn: "outline",
    void: "outline",
};

/** One request in full. Only its answer buttons run in the browser, and they receive ids and permissions alone. */
export function SwapDetail({ churchId, request, openHref }: { churchId: string; request: SwapRequestDetail; openHref?: string }) {
    const t = useTranslations("Swaps");
    const format = useFormatter();
    const partyName = usePartyName();
    const requesterName = partyName(request.requester, request.requesterAwaitingConsent);
    const recipientName = partyName(request.recipient, request.recipientAwaitingConsent);
    const pending = request.status === "pending";
    const moment = (date: Date) => format.dateTime(date, "tableTime");
    const KindIcon = request.kind === "swap" ? ArrowLeftRightIcon : ForwardIcon;

    return (
        <section aria-labelledby="swap-title" className="space-y-6">
            <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">
                        <KindIcon className="mr-1 size-3" aria-hidden="true" />
                        {t(`kind.${request.kind}`)}
                    </Badge>
                    <Badge variant={STATUS_BADGES[request.status]}>{t(`status.${request.status}`)}</Badge>
                    {pending && request.role === "recipient" && <Badge variant="default">{t("awaitingYourAnswer")}</Badge>}
                    {request.role === null && <Badge variant="outline">{t("readOnlyLeadership")}</Badge>}
                </div>
                <h2 id="swap-title" className="text-lg font-semibold">
                    {t("partiesPair", { requester: requesterName, recipient: recipientName })}
                </h2>
                <p className="text-sm text-muted-foreground">{request.ministry.name}</p>
            </div>

            <div className="space-y-2">
                <h3 className="text-sm font-semibold">{t("beforeAfter")}</h3>
                <SwapBeforeAfter
                    requesterName={requesterName}
                    recipientName={recipientName}
                    requesterAssignment={request.requesterAssignment}
                    targetAssignment={request.targetAssignment}
                />
            </div>

            {request.reason && (
                <div className="space-y-1 rounded-lg border bg-muted/30 p-4">
                    <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t("reasonLabel")}</p>
                    <p className="text-sm whitespace-pre-wrap">{request.reason}</p>
                </div>
            )}

            {pending && request.role === "recipient" && request.conflicts && request.conflicts.length > 0 && (
                <ConflictWarningCallout conflicts={request.conflicts.map(toOwnConflict)} />
            )}

            {pending && request.acceptBlocker && (
                <div role="status" className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
                    <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <p>{t(`acceptBlocker.${request.acceptBlocker}`)}</p>
                </div>
            )}

            <div className="space-y-2">
                <h3 className="text-sm font-semibold">{t("timeline")}</h3>
                <ol className="space-y-2 border-l pl-4 text-sm">
                    <li className="flex items-start gap-2">
                        <ClockIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span>{t("requestedAt", { when: moment(request.createdAt) })}</span>
                    </li>
                    {request.resolvedAt && (
                        <li className="space-y-1">
                            <div className="flex items-start gap-2">
                                <ClockIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                                <span>{t("resolvedAt", { status: t(`status.${request.status}`), when: moment(request.resolvedAt) })}</span>
                            </div>
                            {request.voidReason && (
                                <p className="pl-6 text-xs text-muted-foreground">{t(`voidReason.${request.voidReason}`)}</p>
                            )}
                        </li>
                    )}
                </ol>
            </div>

            {pending && request.role && (
                <SwapAnswerActions
                    key={request.id}
                    churchId={churchId}
                    swapId={request.id}
                    kind={request.kind}
                    role={request.role}
                    otherName={(request.role === "recipient" ? request.requester : request.recipient)?.name ?? null}
                    canAccept={request.canAccept}
                    canRefuse={request.canRefuse}
                    canWithdraw={request.canWithdraw}
                    openHref={openHref}
                    className="border-t pt-4"
                />
            )}
        </section>
    );
}
