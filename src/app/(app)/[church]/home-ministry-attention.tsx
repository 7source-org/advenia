import { CheckCircle2Icon } from "lucide-react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { formatLocalDate } from "@/components/format-local-date";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { HomeMinistryAttention } from "@/features/home/schemas";
import { MinistryTile } from "./ministries/ministry-appearance";
import { formatServiceHours } from "./services/format-service-hours";

type AttentionProps = { churchSlug: string; attention: HomeMinistryAttention[] };

type Item = Pick<HomeMinistryAttention["declinedAwaitingReplacement"][number], "service" | "assignmentId" | "positionName" | "person">;
type ServiceRow = {
    service: Item["service"];
    planning?: HomeMinistryAttention["missingOrDraftSchedules"][number];
    vacancies: HomeMinistryAttention["vacantPositions"];
    declines: Item[];
    live: { key: "overdue" | "pending" | "conflict" | "notNotified" | "awaitingConsent"; item: Item }[];
    hasDraft: boolean;
};

function serviceRows(group: HomeMinistryAttention) {
    const rows = new Map<string, ServiceRow>();
    function rowOf({ service }: Pick<Item, "service">) {
        const existing = rows.get(service.id);
        if (existing) return existing;
        const row: ServiceRow = { service, vacancies: [], declines: [], live: [], hasDraft: false };
        rows.set(service.id, row);
        return row;
    }
    for (const item of group.missingOrDraftSchedules) rowOf(item).planning = item;
    for (const item of group.vacantPositions) {
        const row = rowOf(item);
        row.vacancies.push(item);
        if (item.scheduleStatus === "draft") row.hasDraft = true;
    }
    for (const item of group.declinedAwaitingReplacement) rowOf(item).declines.push(item);
    for (const item of group.pendingFollowUp) rowOf(item).live.push({ key: item.overdue ? "overdue" : "pending", item });
    for (const item of group.notNotified) rowOf(item).live.push({ key: "notNotified", item });
    for (const [key, items] of [
        ["conflict", group.conflicts],
        ["awaitingConsent", group.awaitingConsent],
    ] as const) {
        for (const item of items) {
            const row = rowOf(item);
            row.live.push({ key, item });
            if (item.scheduleStatus === "draft") row.hasDraft = true;
        }
    }
    return [...rows.values()].sort(
        ({ service: a }, { service: b }) =>
            a.localDate.localeCompare(b.localDate) ||
            a.startTime.localeCompare(b.startTime) ||
            a.name.localeCompare(b.name) ||
            a.id.localeCompare(b.id),
    );
}

const liveBadgeVariant = {
    overdue: "destructive",
    pending: "warning",
    conflict: "destructive",
    notNotified: "warning",
    awaitingConsent: "warning",
} as const;

async function MinistryAttentionCard({ churchSlug, group, split }: { churchSlug: string; group: HomeMinistryAttention; split: boolean }) {
    const [t, schedules, services, format] = await Promise.all([
        getTranslations("ChurchHome.ministryAttention"),
        getTranslations("Schedules"),
        getTranslations("Services"),
        getFormatter(),
    ]);
    const Heading = split ? "h4" : "h3";
    return (
        <article
            aria-labelledby={`attention-${group.ministry.id}`}
            className="overflow-hidden rounded-xl bg-card shadow-card dark:ring-1 dark:ring-border text-card-foreground">
            <Heading id={`attention-${group.ministry.id}`} className="flex items-center gap-2.5 px-5 py-4 font-semibold">
                <MinistryTile icon={group.ministry.icon} color={group.ministry.color} size="sm" />
                {group.ministry.name}
            </Heading>
            <ul className="divide-y border-t">
                {serviceRows(group).map(({ service, planning, vacancies, declines, live, hasDraft }) => {
                    const action =
                        planning?.status === "absent"
                            ? "create"
                            : planning?.status === "draft" || hasDraft
                              ? "openDraft"
                              : declines.length
                                ? "replace"
                                : "openSchedule";
                    return (
                        <li key={service.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                            <div className="min-w-0 space-y-1.5">
                                <p className="font-medium">{service.name}</p>
                                <p className="text-sm text-muted-foreground">
                                    {formatLocalDate(format, service.localDate, "table")}
                                    {" · "}
                                    {formatServiceHours(format, services, service)}
                                </p>
                                <ul className="flex flex-wrap gap-1.5">
                                    {planning && (
                                        <li>
                                            <Badge variant="outline">{t(planning.status)}</Badge>
                                            {planning.publishBlockers.length > 0 && (
                                                <span className="ms-1.5 text-sm text-muted-foreground">
                                                    {format.list(
                                                        planning.publishBlockers.map((blocker) => schedules(`blockers.${blocker}`)),
                                                    )}
                                                </span>
                                            )}
                                        </li>
                                    )}
                                    {vacancies.map(({ positionId, positionName, remainingVacancies }) => (
                                        <li key={positionId}>
                                            <Badge variant="outline" className="h-auto max-w-full whitespace-normal">
                                                {t("vacant", { count: remainingVacancies })}
                                                {positionName && ` · ${positionName}`}
                                            </Badge>
                                        </li>
                                    ))}
                                    {declines.map(({ assignmentId, person, positionName }) => (
                                        <li key={assignmentId}>
                                            <Badge variant="destructive" className="h-auto max-w-full whitespace-normal">
                                                {t("declined")}
                                                {positionName && ` · ${positionName}`}
                                                {person && ` · ${person.name}`}
                                            </Badge>
                                        </li>
                                    ))}
                                    {live.map(({ key, item }) => (
                                        <li key={`${key}:${item.assignmentId}`}>
                                            <Badge variant={liveBadgeVariant[key]} className="h-auto max-w-full whitespace-normal">
                                                {t(key)}
                                                {item.positionName && ` · ${item.positionName}`}
                                                {item.person && ` · ${item.person.name}`}
                                            </Badge>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                            <Link
                                href={`/${churchSlug}/schedules/${service.id}/${group.ministry.id}`}
                                prefetch={false}
                                aria-label={t("actionLabel", { action: t(action), service: service.name, ministry: group.ministry.name })}
                                className={buttonVariants({ variant: "outline", size: "sm" })}>
                                {t(action)}
                            </Link>
                        </li>
                    );
                })}
            </ul>
        </article>
    );
}

export async function HomeMinistryAttentionSection({ churchSlug, attention }: AttentionProps) {
    const t = await getTranslations("ChurchHome.ministryAttention");
    const own = attention.filter(({ isOwnLed }) => isOwnLed);
    const other = attention.filter(({ isOwnLed }) => !isOwnLed);
    const split = own.length > 0 && other.length > 0;
    return (
        <section aria-labelledby="home-ministry-attention" className="space-y-3">
            <h2 id="home-ministry-attention" className="type-heading">
                {t("title")}
            </h2>
            {attention.length === 0 ? (
                <div className="flex items-center gap-3 rounded-xl bg-card shadow-card dark:ring-1 dark:ring-border px-6 py-4 text-base text-muted-foreground">
                    <CheckCircle2Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                    <span>{t("allCaughtUp")}</span>
                </div>
            ) : split ? (
                (
                    [
                        { heading: "own", groups: own },
                        { heading: "other", groups: other },
                    ] as const
                ).map(({ heading, groups }) => (
                    <div key={heading} className="space-y-3">
                        <h3 className="text-base font-semibold">{t(heading)}</h3>
                        {groups.map((group) => (
                            <MinistryAttentionCard key={group.ministry.id} churchSlug={churchSlug} group={group} split />
                        ))}
                    </div>
                ))
            ) : (
                attention.map((group) => (
                    <MinistryAttentionCard key={group.ministry.id} churchSlug={churchSlug} group={group} split={false} />
                ))
            )}
        </section>
    );
}
