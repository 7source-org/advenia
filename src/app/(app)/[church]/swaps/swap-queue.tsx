import { ArrowLeftIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { NothingInFilter, NothingYet } from "@/components/empty-state";
import { AddressPager } from "@/components/pager";
import { buttonVariants } from "@/components/ui/button";
import type { SwapRequest } from "@/features/swaps/schemas";
import { cn } from "@/lib/utils";
import { MinistryFilter } from "./ministry-filter";
import type { SwapQueueData } from "./queue-data";
import { SwapDetail } from "./swap-detail";
import { SwapBackLink, SwapItemLink, SwapSlide } from "./swap-slide";
import { type QueueFilters, queueHref } from "./swaps-address";
import { useAssignmentLine, usePartyName } from "./swap-text";

/** `open`: the address names this request. `first`: none was asked for, so a wide screen shows this one beside the list. */
function QueueItem({ request, href, shown }: { request: SwapRequest; href: string; shown: "open" | "first" | null }) {
    const t = useTranslations("Swaps");
    const line = useAssignmentLine();
    const partyName = usePartyName();
    return (
        <li>
            <SwapItemLink
                swapId={request.id}
                href={href}
                aria-current={shown === "open" ? "true" : undefined}
                className={cn(
                    "block rounded-lg border p-3 text-left transition",
                    shown === "open" && "border-primary bg-secondary/50 ring-1 ring-primary",
                    shown === "first" && "max-lg:hover:bg-muted/40 lg:border-primary lg:bg-secondary/50 lg:ring-1 lg:ring-primary",
                    !shown && "hover:bg-muted/40",
                )}>
                {/* Not `aria-current`, which a phone would read too, with nothing open there */}
                {shown === "first" && <span className="sr-only max-lg:hidden">{t("shownFirst")}</span>}
                <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                        {request.status === "pending" && request.role === "recipient" && (
                            <>
                                <span
                                    aria-hidden="true"
                                    title={t("awaitingYourAnswer")}
                                    className="inline-block size-2 shrink-0 rounded-full bg-primary"
                                />
                                <span className="sr-only">{t("awaitingYourAnswer")}</span>
                            </>
                        )}
                        <span className="min-w-0 text-base font-semibold break-words">
                            {t(`kind.${request.kind}`)}
                            {" · "}
                            {request.ministry.name}
                        </span>
                    </div>
                    <span className="shrink-0 text-sm text-muted-foreground">{t(`status.${request.status}`)}</span>
                </div>
                <p className="mt-1 truncate text-base">
                    {t("partiesPair", {
                        requester: partyName(request.requester, request.requesterAwaitingConsent),
                        recipient: partyName(request.recipient, request.recipientAwaitingConsent),
                    })}
                </p>
                <p className="mt-0.5 truncate text-sm text-muted-foreground">{line(request.requesterAssignment)}</p>
            </SwapItemLink>
        </li>
    );
}

/** The switch between the person's own requests and those they oversee, and the Ministry among these. */
function ScopeFilters({
    churchSlug,
    hasLink,
    canSeeChurchScope,
    filters,
    ministries,
}: {
    churchSlug: string;
    hasLink: boolean;
    canSeeChurchScope: boolean;
    filters: QueueFilters;
    ministries: SwapQueueData["list"]["oversightMinistries"];
}) {
    const t = useTranslations("Swaps");
    const { scope, status } = filters;
    const onlyMinistry = !canSeeChurchScope && ministries.length === 1 ? ministries[0] : undefined;
    const scopes = [
        { key: "mine", label: t("scopeMine"), active: scope === "mine", href: queueHref(churchSlug, { scope: "mine", status, page: 1 }) },
        {
            key: "oversight",
            label: canSeeChurchScope ? t("scopeChurch") : (onlyMinistry?.name ?? t("scopeMyMinistries")),
            active: scope !== "mine",
            href: queueHref(churchSlug, {
                scope: canSeeChurchScope ? "church" : "ministry",
                ministryId: onlyMinistry?.ministryId,
                status,
                page: 1,
            }),
        },
    ];
    return (
        <>
            {hasLink && (canSeeChurchScope || ministries.length > 0) && (
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="group" aria-label={t("scopeLabel")}>
                    {scopes.map(({ key, label, active, href }) => (
                        <Link
                            key={key}
                            href={href}
                            replace
                            scroll={false}
                            prefetch={false}
                            aria-current={active ? "page" : undefined}
                            className={buttonVariants({
                                size: "sm",
                                variant: active ? "secondary" : "ghost",
                                className: "truncate",
                            })}>
                            {label}
                        </Link>
                    ))}
                </div>
            )}
            {!hasLink && canSeeChurchScope && <p className="px-1 text-sm font-semibold text-muted-foreground">{t("scopeChurch")}</p>}
            {scope !== "mine" && ministries.length > 1 && (
                <MinistryFilter
                    selected={filters.ministryId ?? null}
                    allHref={queueHref(churchSlug, { scope, status, page: 1 })}
                    ministries={ministries.map(({ ministryId, name }) => ({
                        ministryId,
                        name,
                        href: queueHref(churchSlug, { scope, ministryId, status, page: 1 }),
                    }))}
                />
            )}
        </>
    );
}

/** The status in the address. One with no button of its own, as Accepted, joins them while it is in use. */
function StatusFilter({ churchSlug, filters }: { churchSlug: string; filters: QueueFilters }) {
    const t = useTranslations("Swaps");
    const { status } = filters;
    const options: { key: QueueFilters["status"]; label: string }[] = [
        { key: "all", label: t("filterAll") },
        { key: "pending", label: t("filterPending") },
        { key: "history", label: t("filterHistory") },
    ];
    if (status !== "all" && status !== "pending" && status !== "history") options.push({ key: status, label: t(`status.${status}`) });
    return (
        <div className="flex flex-wrap gap-1" role="group" aria-label={t("statusFilterLabel")}>
            {options.map(({ key, label }) => (
                <Link
                    key={key}
                    href={queueHref(churchSlug, { ...filters, status: key, page: 1 })}
                    replace
                    scroll={false}
                    prefetch={false}
                    aria-current={key === status ? "true" : undefined}
                    className={buttonVariants({
                        size: "sm",
                        variant: key === status ? "secondary" : "ghost",
                        className: "rounded-full",
                    })}>
                    {label}
                </Link>
            ))}
        </div>
    );
}

/**
 * The requests of the address, and the one open beside them. Below `lg` there is room for one of the two: the request when
 * the address names one, with the way back to the list, and otherwise the list.
 */
export function SwapQueue({
    church,
    hasLink,
    canSeeChurchScope,
    data: { filters, list, selected, requested, canPropose },
}: {
    church: { id: string; slug: string };
    hasLink: boolean;
    canSeeChurchScope: boolean;
    data: SwapQueueData;
}) {
    const t = useTranslations("Swaps");
    const empty = list.data.length === 0;

    return (
        <SwapSlide requested={requested}>
            {/* A phone goes straight to the request; the title stays for screen readers */}
            <div className={cn("flex flex-wrap items-start justify-between gap-4", requested && "max-lg:sr-only")}>
                <div className="space-y-1">
                    <h1 className="type-title">{t("title")}</h1>
                    <p className={cn("text-muted-foreground", requested && "max-lg:hidden")}>{t("description")}</p>
                </div>
                {canPropose && (
                    <Link
                        href={`/${church.slug}/swaps?new=1`}
                        prefetch={false}
                        className={cn(buttonVariants(), requested && "max-lg:hidden")}>
                        <PlusIcon aria-hidden="true" />
                        {t("newRequest")}
                    </Link>
                )}
            </div>

            <div className={cn("grid grid-cols-1 gap-4", (requested || !empty) && "lg:grid-cols-[340px_minmax(0,1fr)]")}>
                <section
                    aria-labelledby="swap-requests"
                    className={cn(
                        "flex flex-col gap-3 rounded-xl bg-card p-4 shadow-card dark:ring-1 dark:ring-border text-card-foreground",
                        requested && "max-lg:hidden",
                    )}>
                    <h2 id="swap-requests" className="px-1 text-base font-semibold">
                        {t("queueTitle")}
                    </h2>
                    <ScopeFilters
                        churchSlug={church.slug}
                        hasLink={hasLink}
                        canSeeChurchScope={canSeeChurchScope}
                        filters={filters}
                        ministries={list.oversightMinistries}
                    />
                    <StatusFilter churchSlug={church.slug} filters={filters} />

                    {!empty ? (
                        <ul className="space-y-1.5">
                            {list.data.map((request) => (
                                <QueueItem
                                    key={request.id}
                                    request={request}
                                    href={queueHref(church.slug, filters, request.id)}
                                    shown={selected?.id !== request.id ? null : requested ? "open" : "first"}
                                />
                            ))}
                        </ul>
                    ) : filters.status !== "all" || filters.ministryId ? (
                        <NothingInFilter clearHref={queueHref(church.slug, { scope: filters.scope, status: "all", page: 1 })}>
                            {t("noneInFilter")}
                        </NothingInFilter>
                    ) : (
                        <NothingYet hint={canPropose && filters.scope === "mine" && t("emptyListHint")}>{t("emptyList")}</NothingYet>
                    )}

                    <AddressPager pagination={list.pagination} />
                </section>

                {(requested || !empty) && (
                    <div className={cn("min-w-0 space-y-4", !requested && "max-lg:hidden")}>
                        {requested && (
                            <SwapBackLink
                                requestId={selected?.id ?? null}
                                href={queueHref(church.slug, filters)}
                                className={buttonVariants({ variant: "outline", className: "lg:hidden" })}>
                                <ArrowLeftIcon className="mr-1.5 size-4" aria-hidden="true" />
                                {t("backToList")}
                            </SwapBackLink>
                        )}
                        <div className="rounded-xl border bg-card p-4 break-words text-card-foreground sm:p-6">
                            {selected ? (
                                <SwapDetail
                                    churchId={church.id}
                                    request={selected}
                                    openHref={requested ? undefined : queueHref(church.slug, filters, selected.id)}
                                />
                            ) : (
                                <p className="py-12 text-center text-sm text-muted-foreground">
                                    {requested ? t("requestUnavailable") : t("selectRequest")}
                                </p>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </SwapSlide>
    );
}
