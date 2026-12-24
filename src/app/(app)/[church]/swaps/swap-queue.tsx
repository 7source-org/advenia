import { PlusIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { NothingInFilter, NothingYet } from "@/components/empty-state";
import { buttonVariants } from "@/components/ui/button";
import type { SwapRequest } from "@/features/swaps/schemas";
import { cn } from "@/lib/utils";
import { MinistryFilter } from "./ministry-filter";
import type { SwapQueueData } from "./queue-data";
import { SwapDetail } from "./swap-detail";
import { type QueueFilters, queueHref } from "./swaps-address";
import { useAssignmentLine, usePartyName } from "./swap-text";

function QueueItem({ request, href, selected }: { request: SwapRequest; href: string; selected: boolean }) {
    const t = useTranslations("Swaps");
    const line = useAssignmentLine();
    const partyName = usePartyName();
    return (
        <li>
            <Link
                href={href}
                prefetch={false}
                aria-current={selected ? "true" : undefined}
                className={cn(
                    "block rounded-lg border p-3 text-left transition",
                    selected ? "border-primary bg-secondary/50 ring-1 ring-primary" : "hover:bg-muted/40",
                )}>
                <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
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
                        <span className="text-xs font-semibold">
                            {t(`kind.${request.kind}`)}
                            {" · "}
                            {request.ministry.name}
                        </span>
                    </div>
                    <span className="text-xs text-muted-foreground">{t(`status.${request.status}`)}</span>
                </div>
                <p className="mt-1 truncate text-sm font-medium">
                    {t("partiesPair", {
                        requester: partyName(request.requester, request.requesterAwaitingConsent),
                        recipient: partyName(request.recipient, request.recipientAwaitingConsent),
                    })}
                </p>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">{line(request.requesterAssignment)}</p>
            </Link>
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
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted/50 p-1" role="group" aria-label={t("scopeLabel")}>
                    {scopes.map(({ key, label, active, href }) => (
                        <Link
                            key={key}
                            href={href}
                            prefetch={false}
                            aria-current={active ? "page" : undefined}
                            className={buttonVariants({
                                size: "sm",
                                variant: active ? "secondary" : "ghost",
                                className: "h-7 truncate px-2 text-xs",
                            })}>
                            {label}
                        </Link>
                    ))}
                </div>
            )}
            {!hasLink && canSeeChurchScope && <p className="px-1 text-xs font-semibold text-muted-foreground">{t("scopeChurch")}</p>}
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

/** The requests of the address, and the one open beside them. */
export function SwapQueue({
    church,
    hasLink,
    canSeeChurchScope,
    data: { filters, list, selected, requestUnavailable, canPropose },
}: {
    church: { id: string; slug: string };
    hasLink: boolean;
    canSeeChurchScope: boolean;
    data: SwapQueueData;
}) {
    const t = useTranslations("Swaps");
    const { page, status } = filters;
    const activeStatus = status === "pending" || status === "history" ? status : "all";
    const totalPages = Math.max(1, Math.ceil(list.pagination.total / list.pagination.pageSize));
    const pageLink = buttonVariants({ size: "sm", variant: "outline" });

    return (
        <section className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                    <h1 className="type-title">{t("title")}</h1>
                    <p className="text-sm text-muted-foreground">{t("description")}</p>
                </div>
                {canPropose && (
                    <Link href={`/${church.slug}/swaps?new=1`} prefetch={false} className={buttonVariants()}>
                        <PlusIcon className="mr-1.5 size-4" aria-hidden="true" />
                        {t("newRequest")}
                    </Link>
                )}
            </div>

            <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
                <aside className="flex flex-col gap-3 rounded-xl border bg-card p-3 text-card-foreground">
                    <ScopeFilters
                        churchSlug={church.slug}
                        hasLink={hasLink}
                        canSeeChurchScope={canSeeChurchScope}
                        filters={filters}
                        ministries={list.oversightMinistries}
                    />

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
                                href={queueHref(church.slug, { ...filters, status: key, page: 1 })}
                                prefetch={false}
                                className={buttonVariants({
                                    size: "sm",
                                    variant: activeStatus === key ? "secondary" : "ghost",
                                    className: "h-7 px-2.5 text-xs",
                                })}>
                                {label}
                            </Link>
                        ))}
                    </div>

                    {list.data.length === 0 ? (
                        status !== "all" || filters.ministryId ? (
                            <NothingInFilter clearHref={queueHref(church.slug, { scope: filters.scope, status: "all", page: 1 })}>
                                {t("noneInFilter")}
                            </NothingInFilter>
                        ) : (
                            <NothingYet hint={canPropose && filters.scope === "mine" && t("emptyListHint")}>{t("emptyList")}</NothingYet>
                        )
                    ) : (
                        <ul className="space-y-1.5">
                            {list.data.map((request) => (
                                <QueueItem
                                    key={request.id}
                                    request={request}
                                    href={queueHref(church.slug, filters, request.id)}
                                    selected={selected?.id === request.id}
                                />
                            ))}
                        </ul>
                    )}

                    {totalPages > 1 && (
                        <nav className="flex items-center justify-between gap-2 pt-2" aria-label={t("pagination")}>
                            {page > 1 ? (
                                <Link href={queueHref(church.slug, { ...filters, page: page - 1 })} prefetch={false} className={pageLink}>
                                    {t("previousPage")}
                                </Link>
                            ) : (
                                <span />
                            )}
                            {page < totalPages && (
                                <Link href={queueHref(church.slug, { ...filters, page: page + 1 })} prefetch={false} className={pageLink}>
                                    {t("nextPage")}
                                </Link>
                            )}
                        </nav>
                    )}
                </aside>

                <div className="rounded-xl border bg-card p-6 text-card-foreground">
                    {selected ? (
                        <SwapDetail churchId={church.id} request={selected} />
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
