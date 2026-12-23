"use client";

import { AlertTriangleIcon, ArrowRightIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { PendingButton } from "@/components/pending-button";
import { Button, buttonVariants } from "@/components/ui/button";
import type { MinistryAppearance } from "@/features/ministries/schemas";
import type { Conflict } from "@/features/schedules/schemas";
import type { SwapAcceptBlocker, SwapAssignmentSnapshot, SwapKind } from "@/features/swaps/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { MinistryTile } from "./ministries/ministry-appearance";
import { MyConflictList } from "./schedules/conflict-list";
import { formatServiceHours } from "./services/format-service-hours";
import { acceptSwapAction, refuseSwapAction, withdrawSwapAction } from "./swaps/actions";

export type HomeSwapCardItem = {
    id: string;
    kind: SwapKind;
    ministry: MinistryAppearance;
    requesterName: string | null;
    recipientName: string | null;
    requesterAssignment: SwapAssignmentSnapshot;
    targetAssignment: SwapAssignmentSnapshot | null;
    reason: string | null;
    canAccept: boolean;
    canRefuse: boolean;
    canWithdraw: boolean;
    acceptBlocker: SwapAcceptBlocker | null;
    conflicts: Conflict[];
};

function shortDate(format: ReturnType<typeof useFormatter>, localDate: string) {
    return format.dateTime(new Date(`${localDate}T00:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
}

function AssignmentSummary({ assignment }: { assignment: SwapAssignmentSnapshot }) {
    const format = useFormatter();
    const services = useTranslations("Services");
    const details = `${shortDate(format, assignment.service.localDate)} · ${formatServiceHours(format, services, assignment.service)}${assignment.positionName ? ` · ${assignment.positionName}` : ""}`;
    const label = `${assignment.service.name} (${details})`;
    return <span className="font-medium text-foreground">{label}</span>;
}

function ReceivedSwapCard({ churchId, churchSlug, item }: { churchId: string; churchSlug: string; item: HomeSwapCardItem }) {
    const t = useTranslations("ChurchHome");
    const swaps = useTranslations("Swaps");
    const router = useRouter();
    const call = useServerAction();
    const [pendingAction, setPendingAction] = useState<"accept" | "refuse">();
    const [isPending, startTransition] = useTransition();

    const requesterLabel = item.requesterName ?? swaps("nameUnavailable");

    function handleAccept() {
        setPendingAction("accept");
        startTransition(async () => {
            const result = await call(acceptSwapAction, churchId, item.id);
            if (result.ok) {
                toast.success(swaps("acceptedToast"));
                router.refresh();
            } else {
                toastFailure(result);
            }
        });
    }

    function handleRefuse() {
        setPendingAction("refuse");
        startTransition(async () => {
            const result = await call(refuseSwapAction, churchId, item.id);
            if (result.ok) {
                toast.success(swaps("refusedToast"));
                router.refresh();
            } else {
                toastFailure(result);
            }
        });
    }

    return (
        <li className="space-y-3 rounded-2xl border border-l-4 border-l-primary bg-card p-5 text-card-foreground shadow-xs">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                    <MinistryTile icon={item.ministry.icon} color={item.ministry.color} size="sm" />
                    <div className="min-w-0 space-y-1 break-words">
                        <p className="font-semibold">
                            {item.kind === "swap"
                                ? t("receivedSwapHeading", { requester: requesterLabel, ministry: item.ministry.name })
                                : t("receivedHandoverHeading", { requester: requesterLabel, ministry: item.ministry.name })}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                            <span>
                                {t("youTake")}
                                {": "}
                                <AssignmentSummary assignment={item.requesterAssignment} />
                            </span>
                            {item.targetAssignment && (
                                <>
                                    <ArrowRightIcon className="size-3.5 shrink-0" aria-hidden="true" />
                                    <span>
                                        {t("theyTake", { name: requesterLabel })}
                                        {": "}
                                        <AssignmentSummary assignment={item.targetAssignment} />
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
                    className={buttonVariants({ variant: "ghost", size: "sm" })}>
                    {t("details")}
                </Link>
            </div>

            {item.conflicts.length > 0 && (
                <div className="space-y-1.5 rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-sm">
                    <p className="flex items-center gap-1.5 font-medium text-foreground">
                        <AlertTriangleIcon className="size-4 shrink-0 text-destructive" aria-hidden="true" />
                        <span>{swaps("conflictWarningTitle")}</span>
                    </p>
                    <MyConflictList conflicts={item.conflicts} />
                    <p className="text-xs text-muted-foreground">{swaps("conflictWarningHint")}</p>
                </div>
            )}

            {item.acceptBlocker && <p className="text-xs text-muted-foreground">{swaps(`acceptBlocker.${item.acceptBlocker}`)}</p>}

            <div className="flex flex-wrap items-center gap-2">
                {(item.canAccept || item.acceptBlocker) && (
                    <PendingButton
                        type="button"
                        size="sm"
                        pending={isPending && pendingAction === "accept"}
                        pendingLabel={swaps("accepting")}
                        disabled={!item.canAccept || isPending}
                        onClick={handleAccept}>
                        {item.kind === "swap" ? swaps("acceptSwap") : swaps("acceptHandover")}
                    </PendingButton>
                )}
                {item.canRefuse && (
                    <PendingButton
                        type="button"
                        size="sm"
                        variant="outline"
                        pending={isPending && pendingAction === "refuse"}
                        pendingLabel={swaps("refusing")}
                        disabled={isPending}
                        onClick={handleRefuse}>
                        {swaps("refuse")}
                    </PendingButton>
                )}
            </div>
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
    items: HomeSwapCardItem[];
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
                        className="text-xs font-medium text-primary underline-offset-4 hover:underline">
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

function SentSwapRow({ churchId, churchSlug, item }: { churchId: string; churchSlug: string; item: HomeSwapCardItem }) {
    const t = useTranslations("ChurchHome");
    const swaps = useTranslations("Swaps");
    const format = useFormatter();
    const router = useRouter();
    const call = useServerAction();
    const withdrawConfirm = useConfirmDialog();
    const recipientLabel = item.recipientName ?? swaps("nameUnavailable");
    const sentDetails = `${item.ministry.name} · ${item.requesterAssignment.service.name} (${shortDate(format, item.requesterAssignment.service.localDate)})`;

    return (
        <li className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
            <div className="flex min-w-0 items-center gap-2.5 text-sm">
                <MinistryTile icon={item.ministry.icon} color={item.ministry.color} size="sm" />
                <div className="min-w-0 break-words text-muted-foreground">
                    <strong className="font-medium text-foreground">
                        {item.kind === "swap"
                            ? t("sentSwapSummary", { recipient: recipientLabel })
                            : t("sentHandoverSummary", { recipient: recipientLabel })}
                    </strong>
                    {" · "}
                    {sentDetails}
                </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
                <Link
                    href={`/${churchSlug}/swaps?request=${item.id}`}
                    prefetch={false}
                    className={buttonVariants({ variant: "ghost", size: "sm" })}>
                    {t("details")}
                </Link>
                {item.canWithdraw && (
                    <>
                        <Button type="button" size="sm" variant="outline" onClick={withdrawConfirm.show}>
                            {swaps("withdrawRequest")}
                        </Button>
                        <ConfirmDialog
                            {...withdrawConfirm}
                            title={t("withdrawConfirmTitle")}
                            description={t("withdrawConfirmDescription")}
                            confirmLabel={swaps("withdrawRequest")}
                            destructive
                            onConfirm={async () => {
                                const result = await call(withdrawSwapAction, churchId, item.id);
                                if (result.ok) {
                                    toast.success(swaps("withdrawnToast"));
                                    router.refresh();
                                }
                                return result;
                            }}
                        />
                    </>
                )}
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
    items: HomeSwapCardItem[];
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
                        className="text-xs font-medium text-primary underline-offset-4 hover:underline">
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
