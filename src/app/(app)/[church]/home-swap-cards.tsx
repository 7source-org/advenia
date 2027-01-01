"use client";

import { ArrowRightIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import type { ReceivedSwapItem, SentSwapItem } from "./home-items";
import { MinistryTile } from "./ministries/ministry-appearance";
import type { AssignmentLine } from "./swaps/assignment-line";
import { SwapAnswerActions } from "./swaps/swap-answer-actions";
import { ConflictWarningCallout, useAssignmentLine } from "./swaps/swap-text";

function ReceivedSwapCard({ churchId, churchSlug, item }: { churchId: string; churchSlug: string; item: ReceivedSwapItem }) {
    const t = useTranslations("ChurchHome");
    const swaps = useTranslations("Swaps");
    const requesterLabel = item.requesterName ?? swaps("nameUnavailable");

    const line = useAssignmentLine();
    const titleId = `swap-${item.id}-title`;
    const lineId = `swap-${item.id}-line`;
    const describedBy = `${titleId} ${lineId}`;
    const assignmentLine = (assignment: AssignmentLine) => <span className="font-medium text-foreground">{line(assignment)}</span>;

    return (
        <li className="space-y-3 rounded-xl border border-l-4 border-l-primary bg-card p-5 text-card-foreground shadow-card">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                    <MinistryTile icon={item.ministry.icon} color={item.ministry.color} size="sm" />
                    <div className="min-w-0 space-y-1 break-words">
                        <p id={titleId} className="font-semibold">
                            {item.kind === "swap"
                                ? t("receivedSwapHeading", { requester: requesterLabel, ministry: item.ministry.name })
                                : t("receivedHandoverHeading", { requester: requesterLabel, ministry: item.ministry.name })}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                            <span id={lineId}>{t.rich("youTake", { assignment: () => assignmentLine(item.requesterAssignment) })}</span>
                            {item.targetAssignment && (
                                <>
                                    <ArrowRightIcon className="size-3.5 shrink-0" aria-hidden="true" />
                                    <span>
                                        {t.rich("theyTake", {
                                            name: requesterLabel,
                                            assignment: () => assignmentLine(item.targetAssignment!),
                                        })}
                                    </span>
                                </>
                            )}
                        </div>
                        {item.reason && <p className="text-sm text-muted-foreground italic">{item.reason}</p>}
                    </div>
                </div>
                <Link
                    href={`/${churchSlug}/swaps?request=${item.id}`}
                    prefetch={false}
                    aria-describedby={describedBy}
                    className={buttonVariants({ variant: "ghost", size: "sm" })}>
                    {t("details")}
                </Link>
            </div>

            {item.conflicts.length > 0 && <ConflictWarningCallout conflicts={item.conflicts} />}

            {item.acceptBlocker && <p className="text-sm text-muted-foreground">{swaps(`acceptBlocker.${item.acceptBlocker}`)}</p>}

            <SwapAnswerActions
                churchId={churchId}
                swapId={item.id}
                kind={item.kind}
                role="recipient"
                otherName={item.requesterName}
                canAccept={item.canAccept}
                canRefuse={item.canRefuse}
                canWithdraw={false}
                describedBy={describedBy}
                size="sm"
            />
        </li>
    );
}

export function HomeReceivedSwaps({
    churchId,
    churchSlug,
    items,
    hasMore,
}: {
    churchId: string;
    churchSlug: string;
    items: ReceivedSwapItem[];
    hasMore: boolean;
}) {
    const t = useTranslations("ChurchHome");
    if (items.length === 0) return null;

    return (
        <section aria-labelledby="home-received-swaps" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="home-received-swaps" className="text-sm font-semibold text-muted-foreground">
                    {t("receivedSwapsTitle")}
                </h2>
                {hasMore && (
                    <Link
                        href={`/${churchSlug}/swaps`}
                        prefetch={false}
                        className="text-sm font-medium text-primary underline-offset-4 hover:underline">
                        {t("viewAllSwaps")}
                    </Link>
                )}
            </div>
            <ul className="space-y-3">
                {items.map((item) => (
                    <ReceivedSwapCard key={item.id} churchId={churchId} churchSlug={churchSlug} item={item} />
                ))}
            </ul>
        </section>
    );
}

function SentSwapRow({ churchId, churchSlug, item }: { churchId: string; churchSlug: string; item: SentSwapItem }) {
    const t = useTranslations("ChurchHome");
    const swaps = useTranslations("Swaps");
    const line = useAssignmentLine();
    const summaryId = `swap-${item.id}-summary`;
    const recipientLabel = item.recipientName ?? swaps("nameUnavailable");

    return (
        <li className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
            <div className="flex min-w-0 items-center gap-2.5 text-base">
                <MinistryTile icon={item.ministry.icon} color={item.ministry.color} size="sm" />
                <div id={summaryId} className="min-w-0 break-words text-muted-foreground">
                    <strong className="font-medium text-foreground">
                        {item.kind === "swap"
                            ? t("sentSwapSummary", { recipient: recipientLabel })
                            : t("sentHandoverSummary", { recipient: recipientLabel })}
                    </strong>
                    {" · "}
                    {item.ministry.name}
                    {" · "}
                    {line(item.requesterAssignment)}
                </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
                <Link
                    href={`/${churchSlug}/swaps?request=${item.id}`}
                    prefetch={false}
                    aria-describedby={summaryId}
                    className={buttonVariants({ variant: "ghost", size: "sm" })}>
                    {t("details")}
                </Link>
                <SwapAnswerActions
                    churchId={churchId}
                    swapId={item.id}
                    kind={item.kind}
                    role="requester"
                    otherName={item.recipientName}
                    canAccept={false}
                    canRefuse={false}
                    canWithdraw={item.canWithdraw}
                    describedBy={summaryId}
                    size="sm"
                />
            </div>
        </li>
    );
}

export function HomeSentSwaps({
    churchId,
    churchSlug,
    items,
    hasMore,
}: {
    churchId: string;
    churchSlug: string;
    items: SentSwapItem[];
    hasMore: boolean;
}) {
    const t = useTranslations("ChurchHome");
    if (items.length === 0) return null;

    return (
        <section aria-labelledby="home-sent-swaps" className="space-y-2 rounded-2xl border border-dashed bg-card/60 px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="home-sent-swaps" className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    {t("sentSwapsTitle")}
                </h2>
                {hasMore && (
                    <Link
                        href={`/${churchSlug}/swaps`}
                        prefetch={false}
                        className="text-sm font-medium text-primary underline-offset-4 hover:underline">
                        {t("viewAllSwaps")}
                    </Link>
                )}
            </div>
            <ul className="divide-y divide-border/60">
                {items.map((item) => (
                    <SentSwapRow key={item.id} churchId={churchId} churchSlug={churchSlug} item={item} />
                ))}
            </ul>
        </section>
    );
}
