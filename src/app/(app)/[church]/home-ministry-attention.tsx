import { CheckCircle2Icon } from "lucide-react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { HomeMinistryAttention } from "@/features/home/schemas";
import { MinistryTile } from "./ministries/ministry-appearance";
import { formatServiceHours } from "./services/format-service-hours";

type AttentionProps = { churchSlug: string; attention: HomeMinistryAttention[] };

function serviceRows(group: HomeMinistryAttention) {
    const { missingOrDraftSchedules, vacantPositions, declinedAwaitingReplacement } = group;
    const services = new Map(
        [...missingOrDraftSchedules, ...vacantPositions, ...declinedAwaitingReplacement].map(({ service }) => [service.id, service]),
    );
    return [...services.values()]
        .sort(
            (a, b) =>
                a.localDate.localeCompare(b.localDate) ||
                a.startTime.localeCompare(b.startTime) ||
                a.name.localeCompare(b.name) ||
                a.id.localeCompare(b.id),
        )
        .map((service) => ({
            service,
            planning: missingOrDraftSchedules.find((item) => item.service.id === service.id),
            vacancies: vacantPositions.filter((item) => item.service.id === service.id),
            declines: declinedAwaitingReplacement.filter((item) => item.service.id === service.id),
        }));
}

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
            className="overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-xs">
            <Heading id={`attention-${group.ministry.id}`} className="flex items-center gap-2.5 px-5 py-4 font-semibold">
                <MinistryTile icon={group.ministry.icon} color={group.ministry.color} size="sm" />
                {group.ministry.name}
            </Heading>
            <ul className="divide-y border-t">
                {serviceRows(group).map(({ service, planning, vacancies, declines }) => {
                    const action =
                        planning?.status === "absent"
                            ? "create"
                            : planning?.status === "draft" || vacancies.some(({ scheduleStatus }) => scheduleStatus === "draft")
                              ? "openDraft"
                              : declines.length
                                ? "replace"
                                : "openSchedule";
                    return (
                        <li key={service.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                            <div className="min-w-0 space-y-1.5">
                                <p className="font-medium">{service.name}</p>
                                <p className="text-sm text-muted-foreground">
                                    {format.dateTime(new Date(`${service.localDate}T00:00:00Z`), { dateStyle: "medium", timeZone: "UTC" })}
                                    {" · "}
                                    {formatServiceHours(format, services, service)}
                                </p>
                                <ul className="flex flex-wrap gap-1.5">
                                    {planning && (
                                        <li>
                                            <Badge variant="secondary">{t(planning.status)}</Badge>
                                            {planning.publishBlockers.length > 0 && (
                                                <span className="ms-1.5 text-xs text-muted-foreground">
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
                <div className="flex items-center gap-3 rounded-2xl border bg-card px-6 py-4 text-sm text-muted-foreground shadow-xs">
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
                        <h3 className="text-sm font-semibold">{t(heading)}</h3>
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
