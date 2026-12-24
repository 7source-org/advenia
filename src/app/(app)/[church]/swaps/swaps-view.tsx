"use client";

import { useEffect, useId, useState, useTransition } from "react";
import {
    ArrowLeftIcon,
    ArrowLeftRightIcon,
    ArrowRightIcon,
    CheckIcon,
    ClockIcon,
    ForwardIcon,
    InfoIcon,
    PlusIcon,
    XIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { formatServiceHours } from "@/components/format-service-hours";
import { Badge } from "@/components/ui/badge";
import { PendingButton } from "@/components/pending-button";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SWAP_REASON_MAX_LENGTH } from "@/features/swaps/constants";
import type {
    SwapAssignmentSnapshot,
    SwapKind,
    SwapList,
    SwapOptions,
    SwapParty,
    SwapRequestDetail,
    SwapScope,
    SwapStatusFilter,
} from "@/features/swaps/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { cn } from "@/lib/utils";
import { MyConflictList } from "../schedules/conflict-list";
import { acceptSwapAction, createSwapAction, loadSwapOptionsAction, refuseSwapAction, withdrawSwapAction } from "./actions";

export type InitiableAssignment = SwapAssignmentSnapshot & {
    publishedAt: Date;
    ministry: { ministryId: string; name: string };
};

export type InitialSwapComposer = {
    kind: SwapKind;
    /** The caller's Assignment, kept when it can no longer be swapped; null when there is none to preselect. */
    assignmentId: string | null;
    targetAssignmentId?: string;
    targetMinistryId?: string;
};

const localDateOf = (value: string) => new Date(`${value}T00:00:00Z`);

function formatAssignmentSummary(
    format: ReturnType<typeof useFormatter>,
    services: ReturnType<typeof useTranslations<"Services">>,
    t: ReturnType<typeof useTranslations<"Swaps">>,
    assignment: Pick<SwapAssignmentSnapshot, "positionName" | "service">,
) {
    const date = format.dateTime(localDateOf(assignment.service.localDate), { dateStyle: "medium", timeZone: "UTC" });
    const hours = formatServiceHours(format, services, assignment.service);
    const position = assignment.positionName ?? t("defaultPosition");
    return `${assignment.service.name} · ${date} · ${hours} · ${position}`;
}

function ConflictWarningCallout({ conflicts }: { conflicts: NonNullable<SwapRequestDetail["conflicts"]> }) {
    const t = useTranslations("Swaps");
    return (
        <div role="status" className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4">
            <p className="text-sm font-semibold">{t("conflictWarningTitle")}</p>
            <MyConflictList conflicts={conflicts} />
            <p className="text-xs text-muted-foreground">{t("conflictWarningHint")}</p>
        </div>
    );
}

const ALL_MINISTRIES_VALUE = "__all__";

function partyName(t: ReturnType<typeof useTranslations<"Swaps">>, party: SwapParty | null, awaitingConsent = false) {
    if (party) return party.name;
    return awaitingConsent ? t("nameUnavailable") : t("removedPerson");
}

function statusBadgeVariant(status: SwapRequestDetail["status"]): "default" | "secondary" | "destructive" | "outline" {
    if (status === "accepted") return "default";
    if (status === "pending") return "secondary";
    if (status === "refused") return "destructive";
    return "outline";
}

export function SwapsView({
    churchId,
    churchSlug,
    statusFilter,
    scope,
    ministryId,
    hasLink,
    canSeeChurchScope,
    oversightMinistries,
    page,
    list,
    selected,
    requestUnavailable = false,
    initiableAssignments,
    initialComposer = null,
}: {
    churchId: string;
    churchSlug: string;
    statusFilter: SwapStatusFilter;
    scope: SwapScope;
    ministryId: string | null;
    hasLink: boolean;
    canSeeChurchScope: boolean;
    oversightMinistries: readonly { ministryId: string; name: string }[];
    page: number;
    list: SwapList;
    selected: SwapRequestDetail | null;
    /** The request asked for by id does not exist or may not be read: the same text for both. */
    requestUnavailable?: boolean;
    initiableAssignments: readonly InitiableAssignment[];
    initialComposer?: InitialSwapComposer | null;
}) {
    const t = useTranslations("Swaps");
    const services = useTranslations("Services");
    const format = useFormatter();
    const router = useRouter();
    const [composing, setComposing] = useState(initialComposer !== null);
    const [composerSeed, setComposerSeed] = useState<InitialSwapComposer | null>(initialComposer);

    const baseHref = `/${churchSlug}/swaps`;
    const buildHref = (overrides: {
        scope?: SwapScope;
        ministryId?: string | null;
        status?: SwapStatusFilter;
        page?: number;
        request?: string | null;
    }) => {
        const nextScope = overrides.scope ?? scope;
        const nextMinistryId = overrides.ministryId === undefined ? ministryId : overrides.ministryId;
        const nextStatus = overrides.status ?? statusFilter;
        const nextPage = overrides.page ?? 1;
        const nextRequest = overrides.request ?? null;
        const params = new URLSearchParams();
        if (nextScope !== "mine") params.set("scope", nextScope);
        if (nextScope !== "mine" && nextMinistryId) params.set("ministryId", nextMinistryId);
        if (nextStatus !== "all") params.set("status", nextStatus);
        if (nextPage > 1) params.set("page", String(nextPage));
        if (nextRequest) params.set("request", nextRequest);
        const query = params.toString();
        return query ? `${baseHref}?${query}` : baseHref;
    };
    const filterHref = (nextStatus: "all" | "pending" | "history") => buildHref({ status: nextStatus, page: 1, request: null });
    const itemHref = (swapId: string) => buildHref({ page, request: swapId });
    const pageHref = (nextPage: number) => buildHref({ page: nextPage, request: null });

    const showOversightSwitch = hasLink && (canSeeChurchScope || oversightMinistries.length > 0);
    const showMinistryFilter = scope !== "mine" && oversightMinistries.length > 1;
    const singleMinistry = !canSeeChurchScope && oversightMinistries.length === 1 ? oversightMinistries[0] : null;
    const oversightScopeTarget: SwapScope = canSeeChurchScope ? "church" : "ministry";
    const oversightScopeLabel = canSeeChurchScope ? t("scopeChurch") : singleMinistry ? singleMinistry.name : t("scopeMyMinistries");
    const ministryFilterItems = Object.fromEntries([
        [ALL_MINISTRIES_VALUE, t("allMinistries")],
        ...oversightMinistries.map((m) => [m.ministryId, m.name]),
    ]);

    if (composing) {
        return (
            <InlineSwapComposer
                churchId={churchId}
                assignments={initiableAssignments}
                initialComposer={composerSeed}
                onCancel={() => {
                    setComposing(false);
                    setComposerSeed(null);
                    if (initialComposer) router.replace(baseHref);
                }}
                onCreated={(created) => {
                    setComposing(false);
                    setComposerSeed(null);
                    router.push(`${baseHref}?request=${created.id}`);
                    router.refresh();
                }}
            />
        );
    }

    const activeFilter = statusFilter === "pending" || statusFilter === "history" ? statusFilter : "all";
    const totalPages = Math.max(1, Math.ceil(list.pagination.total / list.pagination.pageSize));

    return (
        <section className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                    <h1 className="type-title">{t("title")}</h1>
                    <p className="text-sm text-muted-foreground">{t("description")}</p>
                </div>
                {initiableAssignments.length > 0 && (
                    <Button
                        type="button"
                        onClick={() => {
                            setComposerSeed(null);
                            setComposing(true);
                        }}>
                        <PlusIcon className="mr-1.5 size-4" aria-hidden="true" />
                        {t("newRequest")}
                    </Button>
                )}
            </div>

            <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
                {/* Left master queue */}
                <aside className="flex flex-col gap-3 rounded-xl border bg-card p-3 text-card-foreground">
                    {showOversightSwitch && (
                        <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted/50 p-1" role="group" aria-label={t("scopeLabel")}>
                            <Link
                                href={buildHref({ scope: "mine", ministryId: null, page: 1, request: null })}
                                prefetch={false}
                                aria-current={scope === "mine" ? "page" : undefined}
                                className={buttonVariants({
                                    size: "sm",
                                    variant: scope === "mine" ? "secondary" : "ghost",
                                    className: "h-7 truncate px-2 text-xs",
                                })}>
                                {t("scopeMine")}
                            </Link>
                            <Link
                                href={buildHref({
                                    scope: oversightScopeTarget,
                                    ministryId: singleMinistry ? singleMinistry.ministryId : null,
                                    page: 1,
                                    request: null,
                                })}
                                prefetch={false}
                                aria-current={scope !== "mine" ? "page" : undefined}
                                className={buttonVariants({
                                    size: "sm",
                                    variant: scope !== "mine" ? "secondary" : "ghost",
                                    className: "h-7 truncate px-2 text-xs",
                                })}>
                                {oversightScopeLabel}
                            </Link>
                        </div>
                    )}

                    {!hasLink && canSeeChurchScope && (
                        <div className="flex items-center justify-between gap-2 px-1">
                            <span className="text-xs font-semibold text-muted-foreground">{t("scopeChurch")}</span>
                        </div>
                    )}

                    {showMinistryFilter && (
                        <Select
                            items={ministryFilterItems}
                            value={ministryId ?? ALL_MINISTRIES_VALUE}
                            onValueChange={(value) => {
                                const next = !value || value === ALL_MINISTRIES_VALUE ? null : String(value);
                                router.push(buildHref({ ministryId: next, page: 1, request: null }));
                            }}>
                            <SelectTrigger size="sm" className="w-full text-xs" aria-label={t("ministryFilterLabel")}>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value={ALL_MINISTRIES_VALUE}>{t("allMinistries")}</SelectItem>
                                {oversightMinistries.map((m) => (
                                    <SelectItem key={m.ministryId} value={m.ministryId}>
                                        {m.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    )}

                    <div className="flex flex-wrap gap-1" role="group" aria-label={t("title")}>
                        {(
                            [
                                ["all", t("filterAll")],
                                ["pending", t("filterPending")],
                                ["history", t("filterHistory")],
                            ] as const
                        ).map(([key, label]) => (
                            <Link
                                key={key}
                                href={filterHref(key)}
                                prefetch={false}
                                className={buttonVariants({
                                    size: "sm",
                                    variant: activeFilter === key ? "secondary" : "ghost",
                                    className: "h-7 px-2.5 text-xs",
                                })}>
                                {label}
                            </Link>
                        ))}
                    </div>

                    {list.data.length === 0 ? (
                        <p className="py-8 text-center text-xs text-muted-foreground">{t("emptyList")}</p>
                    ) : (
                        <ul className="space-y-1.5">
                            {list.data.map((req) => {
                                const isSelected = selected?.id === req.id;
                                const needsMyAnswer = req.status === "pending" && req.role === "recipient";
                                return (
                                    <li key={req.id}>
                                        <Link
                                            href={itemHref(req.id)}
                                            prefetch={false}
                                            aria-current={isSelected ? "true" : undefined}
                                            className={cn(
                                                "block rounded-lg border p-3 text-left transition",
                                                isSelected ? "border-primary bg-secondary/50 ring-1 ring-primary" : "hover:bg-muted/40",
                                            )}>
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="flex items-center gap-1.5">
                                                    {needsMyAnswer && (
                                                        <>
                                                            <span
                                                                aria-hidden="true"
                                                                title={t("awaitingYourAnswer")}
                                                                className="inline-block size-2 shrink-0 rounded-full bg-primary"
                                                            />
                                                            <span className="sr-only">{t("awaitingYourAnswer")}</span>
                                                        </>
                                                    )}
                                                    <span className="text-xs font-semibold">
                                                        {t(`kind.${req.kind}`)}
                                                        {" · "}
                                                        {req.ministry.name}
                                                    </span>
                                                </div>
                                                <span className="text-xs text-muted-foreground">{t(`status.${req.status}`)}</span>
                                            </div>
                                            <p className="mt-1 truncate text-sm font-medium">
                                                {t("partiesPair", {
                                                    requester: partyName(t, req.requester, req.requesterAwaitingConsent),
                                                    recipient: partyName(t, req.recipient, req.recipientAwaitingConsent),
                                                })}
                                            </p>
                                            <p className="mt-0.5 truncate text-xs text-muted-foreground">
                                                {formatAssignmentSummary(format, services, t, req.requesterAssignment)}
                                            </p>
                                        </Link>
                                    </li>
                                );
                            })}
                        </ul>
                    )}

                    {totalPages > 1 && (
                        <nav className="flex items-center justify-between gap-2 pt-2" aria-label={t("pagination")}>
                            {page > 1 ? (
                                <Link
                                    href={pageHref(page - 1)}
                                    prefetch={false}
                                    className={buttonVariants({ size: "sm", variant: "outline" })}>
                                    {t("previousPage")}
                                </Link>
                            ) : (
                                <span />
                            )}
                            {page < totalPages && (
                                <Link
                                    href={pageHref(page + 1)}
                                    prefetch={false}
                                    className={buttonVariants({ size: "sm", variant: "outline" })}>
                                    {t("nextPage")}
                                </Link>
                            )}
                        </nav>
                    )}
                </aside>

                {/* Right detail pane */}
                <div className="rounded-xl border bg-card p-6 text-card-foreground">
                    {selected ? (
                        <SwapDetailPane churchId={churchId} request={selected} onUpdated={() => router.refresh()} />
                    ) : (
                        <p className="py-12 text-center text-sm text-muted-foreground">
                            {requestUnavailable ? t("requestUnavailable") : t("selectRequest")}
                        </p>
                    )}
                </div>
            </div>
        </section>
    );
}

function SwapDetailPane({ churchId, request, onUpdated }: { churchId: string; request: SwapRequestDetail; onUpdated: () => void }) {
    const t = useTranslations("Swaps");
    const services = useTranslations("Services");
    const format = useFormatter();
    const call = useServerAction();
    const [pendingAction, setPendingAction] = useState<"accept" | "refuse" | "withdraw" | null>(null);

    const requesterName = partyName(t, request.requester, request.requesterAwaitingConsent);
    const recipientName = partyName(t, request.recipient, request.recipientAwaitingConsent);

    async function runDetailAction(action: "accept" | "refuse" | "withdraw") {
        setPendingAction(action);
        try {
            const result =
                action === "accept"
                    ? await call(acceptSwapAction, churchId, request.id)
                    : action === "refuse"
                      ? await call(refuseSwapAction, churchId, request.id)
                      : await call(withdrawSwapAction, churchId, request.id);
            if (result.ok) {
                toast.success(action === "accept" ? t("acceptedToast") : action === "refuse" ? t("refusedToast") : t("withdrawnToast"));
                onUpdated();
            } else {
                toastFailure(result);
            }
        } finally {
            setPendingAction(null);
        }
    }

    const showRecipientActions = request.status === "pending" && request.role === "recipient";
    const showRequesterActions = request.status === "pending" && request.role === "requester";

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">
                            {request.kind === "swap" ? (
                                <ArrowLeftRightIcon className="mr-1 size-3" aria-hidden="true" />
                            ) : (
                                <ForwardIcon className="mr-1 size-3" aria-hidden="true" />
                            )}
                            {t(`kind.${request.kind}`)}
                        </Badge>
                        <Badge variant={statusBadgeVariant(request.status)}>{t(`status.${request.status}`)}</Badge>
                        {request.status === "pending" && request.role === "recipient" && (
                            <Badge variant="default">{t("awaitingYourAnswer")}</Badge>
                        )}
                        {request.role === null && <Badge variant="outline">{t("readOnlyLeadership")}</Badge>}
                    </div>
                    <h2 className="text-lg font-semibold">{t("partiesPair", { requester: requesterName, recipient: recipientName })}</h2>
                    <p className="text-sm text-muted-foreground">{request.ministry.name}</p>
                </div>
            </div>

            {/* Before -> After visual card */}
            <div className="space-y-2">
                <h3 className="text-sm font-semibold">{t("beforeAfter")}</h3>
                <div className="grid gap-3 md:grid-cols-2">
                    <div className="space-y-2 rounded-lg border bg-muted/30 p-4">
                        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("before")}</p>
                        <div className="space-y-2 text-sm">
                            <div>
                                <p className="font-medium">{requesterName}</p>
                                <p className="text-xs text-muted-foreground">
                                    {formatAssignmentSummary(format, services, t, request.requesterAssignment)}
                                </p>
                            </div>
                            {request.targetAssignment && (
                                <div className="border-t pt-2">
                                    <p className="font-medium">{recipientName}</p>
                                    <p className="text-xs text-muted-foreground">
                                        {formatAssignmentSummary(format, services, t, request.targetAssignment)}
                                    </p>
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="space-y-2 rounded-lg border bg-secondary/30 p-4">
                        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("after")}</p>
                        <div className="space-y-2 text-sm">
                            <div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <p className="font-medium">{recipientName}</p>
                                    <Badge variant="secondary" className="text-xs">
                                        {t("becomesConfirmed")}
                                    </Badge>
                                </div>
                                <p className="text-xs text-muted-foreground">
                                    {formatAssignmentSummary(format, services, t, request.requesterAssignment)}
                                </p>
                            </div>
                            {request.targetAssignment ? (
                                <div className="border-t pt-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <p className="font-medium">{requesterName}</p>
                                        <Badge variant="secondary" className="text-xs">
                                            {t("becomesConfirmed")}
                                        </Badge>
                                    </div>
                                    <p className="text-xs text-muted-foreground">
                                        {formatAssignmentSummary(format, services, t, request.targetAssignment)}
                                    </p>
                                </div>
                            ) : (
                                <div className="border-t pt-2">
                                    <p className="font-medium">{requesterName}</p>
                                    <p className="text-xs text-muted-foreground">{t("leavesAssignment")}</p>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* Optional reason callout */}
            {request.reason && (
                <div className="space-y-1 rounded-lg border bg-muted/30 p-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("reasonLabel")}</p>
                    <p className="text-sm whitespace-pre-wrap">{request.reason}</p>
                </div>
            )}

            {/* Recipient's own incoming Conflicts (non-blocking) */}
            {request.status === "pending" && request.role === "recipient" && request.conflicts && request.conflicts.length > 0 && (
                <ConflictWarningCallout conflicts={request.conflicts} />
            )}

            {/* Time zone review or accept blocker notice */}
            {request.status === "pending" && request.acceptBlocker && (
                <div role="status" className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
                    <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <p>{t(`acceptBlocker.${request.acceptBlocker}`)}</p>
                </div>
            )}

            {/* Timeline */}
            <div className="space-y-2">
                <h3 className="text-sm font-semibold">{t("timeline")}</h3>
                <ol className="space-y-2 border-l pl-4 text-sm">
                    <li className="flex items-start gap-2">
                        <ClockIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span>
                            {t("requestedAt", {
                                when: format.dateTime(new Date(request.createdAt), { dateStyle: "medium", timeStyle: "short" }),
                            })}
                        </span>
                    </li>
                    {request.resolvedAt && (
                        <li className="space-y-1">
                            <div className="flex items-start gap-2">
                                <ClockIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                                <span>
                                    {t("resolvedAt", {
                                        status: t(`status.${request.status}`),
                                        when: format.dateTime(new Date(request.resolvedAt), { dateStyle: "medium", timeStyle: "short" }),
                                    })}
                                </span>
                            </div>
                            {request.voidReason && (
                                <p className="pl-6 text-xs text-muted-foreground">{t(`voidReason.${request.voidReason}`)}</p>
                            )}
                        </li>
                    )}
                </ol>
            </div>

            {/* Bottom action bar */}
            {(showRecipientActions || showRequesterActions) && (
                <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
                    {showRecipientActions && (
                        <>
                            <PendingButton
                                type="button"
                                variant="outline"
                                pending={pendingAction === "refuse"}
                                pendingLabel={t("refusing")}
                                disabled={!request.canRefuse || pendingAction !== null}
                                onClick={() => runDetailAction("refuse")}>
                                <XIcon className="mr-1.5 size-4" aria-hidden="true" />
                                {t("refuse")}
                            </PendingButton>
                            <PendingButton
                                type="button"
                                pending={pendingAction === "accept"}
                                pendingLabel={t("accepting")}
                                disabled={!request.canAccept || pendingAction !== null}
                                onClick={() => runDetailAction("accept")}>
                                <CheckIcon className="mr-1.5 size-4" aria-hidden="true" />
                                {request.kind === "swap" ? t("acceptSwap") : t("acceptHandover")}
                            </PendingButton>
                        </>
                    )}
                    {showRequesterActions && (
                        <PendingButton
                            type="button"
                            variant="outline"
                            pending={pendingAction === "withdraw"}
                            pendingLabel={t("withdrawing")}
                            disabled={!request.canWithdraw || pendingAction !== null}
                            onClick={() => runDetailAction("withdraw")}>
                            <XIcon className="mr-1.5 size-4" aria-hidden="true" />
                            {t("withdrawRequest")}
                        </PendingButton>
                    )}
                </div>
            )}
        </div>
    );
}

function InlineSwapComposer({
    churchId,
    assignments,
    initialComposer = null,
    onCancel,
    onCreated,
}: {
    churchId: string;
    assignments: readonly InitiableAssignment[];
    initialComposer?: InitialSwapComposer | null;
    onCancel: () => void;
    onCreated: (created: SwapRequestDetail) => void;
}) {
    const t = useTranslations("Swaps");
    const services = useTranslations("Services");
    const common = useTranslations("Common");
    const format = useFormatter();

    const call = useServerAction();
    const assignmentSelectId = useId();
    const reasonFieldId = useId();

    const pickerAssignments = initialComposer?.targetMinistryId
        ? assignments.filter((a) => a.ministry.ministryId === initialComposer.targetMinistryId)
        : assignments;
    const effectiveAssignments = pickerAssignments.length > 0 ? pickerAssignments : assignments;

    const [sourceId, setSourceId] = useState(initialComposer ? initialComposer.assignmentId : (assignments[0]?.id ?? null));
    const [kind, setKind] = useState<SwapKind>(initialComposer?.kind ?? "swap");
    const [optionsState, setOptionsState] = useState<{ assignmentId: string; data: SwapOptions | null } | null>(null);
    const [targetAssignmentId, setTargetAssignmentId] = useState<string | null>(initialComposer?.targetAssignmentId ?? null);
    const [recipientPersonId, setRecipientPersonId] = useState<string | null>(null);
    const [reason, setReason] = useState("");
    const [submitting, startSubmit] = useTransition();

    // Never another Assignment in place of the chosen one: the request would be about something the person did not pick.
    const activeSource = effectiveAssignments.find((a) => a.id === sourceId) ?? null;
    const activeSourceId = activeSource?.id ?? null;
    const loadingOptions = activeSourceId !== null && optionsState?.assignmentId !== activeSourceId;
    const options = activeSourceId !== null && optionsState?.assignmentId === activeSourceId ? optionsState.data : null;

    useEffect(() => {
        if (activeSourceId === null) return;
        let cancelled = false;
        call(loadSwapOptionsAction, churchId, activeSourceId).then((result) => {
            if (cancelled) return;
            if (result.ok) setOptionsState({ assignmentId: activeSourceId, data: result.data });
            else {
                setOptionsState({ assignmentId: activeSourceId, data: null });
                toastFailure(result);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [call, churchId, activeSourceId]);

    const selectedSwapTarget = options?.swapTargets.find((item) => item.assignmentId === targetAssignmentId) ?? null;
    // Sending the request takes the Assignment out of the list, which is no news to whoever is sending it.
    const sourceUnavailable = sourceId !== null && !activeSource && !submitting;
    const targetUnavailable =
        kind === "swap" &&
        targetAssignmentId !== null &&
        !selectedSwapTarget &&
        (sourceId === null || (options !== null && options.blocker === null));
    const selectedHandoverRecipient = options?.handoverRecipients.find((item) => item.personId === recipientPersonId) ?? null;
    const canSubmit =
        !loadingOptions &&
        !submitting &&
        options !== null &&
        options.blocker === null &&
        ((kind === "swap" && selectedSwapTarget !== null) || (kind === "handover" && selectedHandoverRecipient !== null));

    function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!canSubmit || !options) return;
        startSubmit(async () => {
            const payload =
                kind === "swap" && selectedSwapTarget
                    ? {
                          kind: "swap" as const,
                          requesterAssignmentId: options.assignment.id,
                          requesterSchedulePublishedAt: new Date(options.assignment.publishedAt).toISOString(),
                          targetAssignmentId: selectedSwapTarget.assignmentId,
                          targetSchedulePublishedAt: new Date(selectedSwapTarget.publishedAt).toISOString(),
                          reason: reason.trim() || null,
                      }
                    : {
                          kind: "handover" as const,
                          requesterAssignmentId: options.assignment.id,
                          requesterSchedulePublishedAt: new Date(options.assignment.publishedAt).toISOString(),
                          recipientPersonId: selectedHandoverRecipient!.personId,
                          reason: reason.trim() || null,
                      };
            const result = await call(createSwapAction, churchId, payload);
            if (result.ok) {
                toast.success(t("createdToast"));
                onCreated(result.data);
            } else {
                toastFailure(result);
            }
        });
    }

    const unavailableNotice = (sourceUnavailable || targetUnavailable) && (
        <p role="status" className="rounded-lg border bg-muted/40 p-3 text-sm">
            {sourceUnavailable ? t("assignmentUnavailable") : t("targetUnavailable")}
        </p>
    );

    const header = (
        <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
                <h1 className="type-title">{t("composerTitle")}</h1>
                <p className="text-sm text-muted-foreground">{t("composerDescription")}</p>
            </div>
            <Button type="button" variant="outline" onClick={onCancel}>
                <ArrowLeftIcon className="mr-1.5 size-4" aria-hidden="true" />
                {t("backToList")}
            </Button>
        </div>
    );

    if (assignments.length === 0 && !submitting) {
        return (
            <section className="space-y-6">
                {header}
                {unavailableNotice}
                <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">{t("nothingToOffer")}</p>
            </section>
        );
    }

    return (
        <section className="space-y-6">
            {header}
            {unavailableNotice}
            <form method="post" onSubmit={handleSubmit} className="grid gap-6 lg:grid-cols-2">
                {/* Left column: selectors */}
                <div className="space-y-5 rounded-xl border bg-card p-5 text-card-foreground">
                    <Field>
                        <FieldLabel htmlFor={assignmentSelectId}>{t("stepAssignment")}</FieldLabel>
                        {/* eslint-disable-next-line no-restricted-syntax -- native select kept for existing Playwright selectOption flow */}
                        <select
                            id={assignmentSelectId}
                            value={activeSourceId ?? ""}
                            onChange={(event) => {
                                setSourceId(event.target.value);
                                if (!initialComposer?.targetAssignmentId) setTargetAssignmentId(null);
                                setRecipientPersonId(null);
                            }}
                            className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm">
                            {!activeSource && (
                                <option value="" disabled>
                                    {t("chooseAssignment")}
                                </option>
                            )}
                            {effectiveAssignments.map((item) => (
                                <option key={item.id} value={item.id}>
                                    {item.ministry.name}
                                    {" — "}
                                    {formatAssignmentSummary(format, services, t, item)}
                                </option>
                            ))}
                        </select>
                    </Field>

                    <div className="space-y-2">
                        <p className="text-sm font-medium">{t("stepKind")}</p>
                        <div className="grid grid-cols-2 gap-2">
                            <Button
                                type="button"
                                variant={kind === "swap" ? "secondary" : "outline"}
                                aria-pressed={kind === "swap"}
                                className={cn(kind === "swap" && "border-primary ring-1 ring-primary")}
                                onClick={() => {
                                    setKind("swap");
                                    setRecipientPersonId(null);
                                }}>
                                <ArrowLeftRightIcon className="mr-1.5 size-4" aria-hidden="true" />
                                {t("kind.swap")}
                            </Button>
                            <Button
                                type="button"
                                variant={kind === "handover" ? "secondary" : "outline"}
                                aria-pressed={kind === "handover"}
                                className={cn(kind === "handover" && "border-primary ring-1 ring-primary")}
                                onClick={() => {
                                    setKind("handover");
                                    setTargetAssignmentId(null);
                                }}>
                                <ForwardIcon className="mr-1.5 size-4" aria-hidden="true" />
                                {t("kind.handover")}
                            </Button>
                        </div>
                    </div>

                    <div className="space-y-2">
                        <p className="text-sm font-medium">{kind === "swap" ? t("stepSwapTarget") : t("stepHandoverRecipient")}</p>
                        {!activeSource ? (
                            <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">{t("chooseAssignmentFirst")}</p>
                        ) : loadingOptions ? (
                            <p className="py-4 text-sm text-muted-foreground">{t("loadingOptions")}</p>
                        ) : options?.blocker ? (
                            <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
                                {t(`blocker.${options.blocker}`)}
                            </p>
                        ) : kind === "swap" ? (
                            options && options.swapTargets.length > 0 ? (
                                <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                                    {options.swapTargets.map((candidate) => {
                                        const isActive = candidate.assignmentId === targetAssignmentId;
                                        return (
                                            <button
                                                key={candidate.assignmentId}
                                                type="button"
                                                aria-pressed={isActive}
                                                onClick={() => setTargetAssignmentId(candidate.assignmentId)}
                                                className={cn(
                                                    "w-full rounded-lg border p-3 text-left text-sm transition",
                                                    isActive ? "border-primary bg-secondary/50 ring-1 ring-primary" : "hover:bg-muted/40",
                                                )}>
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                    <p className="font-semibold">{candidate.person.name}</p>
                                                    {candidate.conflicts.length > 0 && (
                                                        <Badge variant="destructive">{t("conflictBadge")}</Badge>
                                                    )}
                                                </div>
                                                <p className="mt-0.5 text-xs text-muted-foreground">
                                                    {formatAssignmentSummary(format, services, t, candidate)}
                                                </p>
                                            </button>
                                        );
                                    })}
                                </div>
                            ) : (
                                <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">{t("noSwapTargets")}</p>
                            )
                        ) : options && options.handoverRecipients.length > 0 ? (
                            <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                                {options.handoverRecipients.map((person) => {
                                    const isActive = person.personId === recipientPersonId;
                                    return (
                                        <button
                                            key={person.personId}
                                            type="button"
                                            aria-pressed={isActive}
                                            onClick={() => setRecipientPersonId(person.personId)}
                                            className={cn(
                                                "w-full rounded-lg border p-3 text-left text-sm transition",
                                                isActive ? "border-primary bg-secondary/50 ring-1 ring-primary" : "hover:bg-muted/40",
                                            )}>
                                            <p className="font-semibold">{person.name}</p>
                                        </button>
                                    );
                                })}
                            </div>
                        ) : (
                            <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">{t("noHandoverRecipients")}</p>
                        )}
                    </div>
                </div>

                {/* Right column: Before -> After preview + reason + submit */}
                <div className="flex flex-col justify-between gap-5 rounded-xl border bg-card p-5 text-card-foreground">
                    <div className="space-y-5">
                        <div className="space-y-2">
                            <h2 className="text-sm font-semibold">{t("previewTitle")}</h2>
                            {activeSource && (kind === "swap" ? selectedSwapTarget : selectedHandoverRecipient) ? (
                                <div className="space-y-3 rounded-lg border bg-muted/30 p-4 text-sm">
                                    <div className="space-y-1">
                                        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("before")}</p>
                                        <p>{formatAssignmentSummary(format, services, t, activeSource)}</p>
                                        {kind === "swap" && selectedSwapTarget && (
                                            <p className="text-muted-foreground">
                                                {selectedSwapTarget.person.name}
                                                {" · "}
                                                {formatAssignmentSummary(format, services, t, selectedSwapTarget)}
                                            </p>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                        <ArrowRightIcon className="size-3.5" aria-hidden="true" />
                                        <span className="font-semibold uppercase tracking-wide">{t("after")}</span>
                                    </div>
                                    <div className="space-y-1">
                                        <p className="font-medium">
                                            {kind === "swap" ? selectedSwapTarget!.person.name : selectedHandoverRecipient!.name}
                                            {" · "}
                                            {t("becomesConfirmed")}
                                        </p>
                                        <p className="text-xs text-muted-foreground">
                                            {formatAssignmentSummary(format, services, t, activeSource)}
                                        </p>
                                        {kind === "swap" && selectedSwapTarget ? (
                                            <p className="pt-1 text-xs text-muted-foreground">
                                                {formatAssignmentSummary(format, services, t, selectedSwapTarget)}
                                                {" · "}
                                                {t("becomesConfirmed")}
                                            </p>
                                        ) : (
                                            <p className="pt-1 text-xs text-muted-foreground">{t("leavesAssignment")}</p>
                                        )}
                                    </div>
                                </div>
                            ) : (
                                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{t("previewEmpty")}</p>
                            )}
                        </div>

                        {kind === "swap" && selectedSwapTarget && selectedSwapTarget.conflicts.length > 0 && (
                            <ConflictWarningCallout conflicts={selectedSwapTarget.conflicts} />
                        )}

                        <Field>
                            <div className="flex items-center justify-between gap-2">
                                <FieldLabel htmlFor={reasonFieldId}>{t("reasonOptional")}</FieldLabel>
                                <span className="text-xs text-muted-foreground">
                                    {t("reasonCounter", { count: reason.length, max: SWAP_REASON_MAX_LENGTH })}
                                </span>
                            </div>
                            <Textarea
                                id={reasonFieldId}
                                value={reason}
                                maxLength={SWAP_REASON_MAX_LENGTH}
                                rows={3}
                                placeholder={t("reasonPlaceholder")}
                                onChange={(event) => setReason(event.target.value)}
                            />
                            <FieldDescription>{t("reasonPrivacyHint")}</FieldDescription>
                        </Field>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
                        <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
                            {common("cancel")}
                        </Button>
                        <PendingButton type="submit" pending={submitting} pendingLabel={t("sendingRequest")} disabled={!canSubmit}>
                            {t("sendRequest")}
                        </PendingButton>
                    </div>
                </div>
            </form>
        </section>
    );
}
