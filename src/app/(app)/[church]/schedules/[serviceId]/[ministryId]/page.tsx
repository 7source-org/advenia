import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { listSchedulesQuery, scheduleKeySchema } from "@/features/schedules/schemas";
import { getSchedule } from "@/features/schedules/service";
import { listSwappableColleagueAssignments } from "@/features/swaps/service";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../../../current-church";
import { formatServiceHours } from "../../../services/format-service-hours";
import { CoverageForm } from "../../coverage-form";
import { AddPerson } from "../../staffing-controls";
import { AssignmentList } from "../../assignment-list";
import { conflictDetails } from "../../conflict-details";
import { ScheduleConflictList } from "../../conflict-list";
import { DiscardDraftButton, RemoveScheduleButton } from "../../discard-draft-button";
import { PublishScheduleButton } from "../../publish-schedule-button";

export async function generateMetadata() {
    const t = await getTranslations("Schedules");
    return { title: t("title") };
}

type Props = {
    params: Promise<{ church: string; serviceId: string; ministryId: string }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function SchedulePage({ params, searchParams }: Props) {
    const { church, ...ids } = await params;
    const key = scheduleKeySchema.safeParse(ids);
    if (!key.success) notFound();
    const context = await currentChurch(church);
    if (!can(context, "church:schedules")) notFound();
    const [schedule, t, services, format, search] = await Promise.all([
        getSchedule(context, key.data).catch((error: unknown) => {
            if (error instanceof ApiError && [403, 404].includes(error.status)) notFound();
            throw error;
        }),
        getTranslations("Schedules"),
        getTranslations("Services"),
        getFormatter(),
        searchParams,
    ]);
    const { service, ministry } = schedule;
    const [details, swapEntry] = await Promise.all([
        conflictDetails(
            context,
            [...schedule.positions, ...schedule.unresolvedAssignments].flatMap(({ assignments }) =>
                assignments.flatMap(({ conflicts }) => conflicts ?? []),
            ),
        ),
        schedule.status === "published" && schedule.id && can(context, "church:swaps")
            ? listSwappableColleagueAssignments(context, schedule.id, ministry.ministryId)
            : Promise.resolve({ canInitiate: false, swappableByTargetId: {} as Record<string, string> }),
    ]);
    const serviceSwapOpen =
        schedule.status === "published" && service.status === "scheduled" && !service.hasStarted && service.timeStatus === "resolved";
    const controls = {
        churchId: context.church.id,
        country: context.church.country,
        schedule: key.data,
        version: schedule.updatedAt.toISOString(),
    };
    const destinations = schedule.positions.filter(({ canAssign }) => canAssign).map(({ positionId, name }) => ({ positionId, name }));
    const query = listSchedulesQuery.catch(listSchedulesQuery.parse({})).parse(search);
    const back = new URLSearchParams({ month: query.month ?? service.localDate.slice(0, 7) });
    if (query.ministryId) back.set("ministryId", query.ministryId);

    return (
        <section className="space-y-4">
            <Link href={`/${church}/schedules?${back}`} prefetch={false} className={buttonVariants({ variant: "outline" })}>
                {t("back")}
            </Link>
            <div className="flex flex-wrap items-center gap-2">
                <h1 className="type-title">{ministry.name}</h1>
                <Badge variant="secondary">{t(schedule.status)}</Badge>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold">{service.name}</p>
                {service.status === "cancelled" && <Badge variant="outline">{services("cancelled")}</Badge>}
                {service.timeStatus === "pending" && <Badge variant="outline">{services("timePending")}</Badge>}
            </div>
            <p className="text-muted-foreground">
                {format.dateTime(new Date(`${service.localDate}T00:00:00Z`), { dateStyle: "long", timeZone: "UTC" })}
                {" · "}
                {formatServiceHours(format, services, service)}
            </p>
            {schedule.confirmationDeadline && (
                <p className="text-sm text-muted-foreground">
                    {t("confirmBy", {
                        date: format.dateTime(new Date(`${schedule.confirmationDeadline}T00:00:00Z`), {
                            dateStyle: "long",
                            timeZone: "UTC",
                        }),
                    })}
                </p>
            )}
            {schedule.status === "published" && service.status === "cancelled" && (
                <p role="alert" className="rounded-lg bg-secondary p-3 text-secondary-foreground">
                    {t("cancelledScheduleNotice")}
                </p>
            )}
            {schedule.status === "published" && service.status === "scheduled" && service.timeStatus === "pending" && (
                <p role="alert" className="rounded-lg bg-secondary p-3 text-secondary-foreground">
                    {t("timePendingScheduleNotice")}
                </p>
            )}
            {schedule.planNeedsReview && (
                <p role="alert" className="rounded-lg bg-secondary p-3 text-secondary-foreground">
                    {t("planNeedsReview")}
                </p>
            )}
            <ul className="divide-y rounded-lg border">
                {schedule.positions.map((position) => (
                    <li key={position.positionId} className="space-y-2 p-4">
                        <div className="flex flex-wrap items-center gap-2">
                            <h2 className="font-semibold">{position.name ?? t("implicitPosition")}</h2>
                            {position.needsReview && <Badge variant="outline">{t("positionsToReview")}</Badge>}
                        </div>
                        <p>{t("target", { count: position.target })}</p>
                        <p className="text-sm text-muted-foreground">
                            {t("vacancies", { count: position.vacancies })}
                            {position.excess > 0 && (
                                <>
                                    {" · "}
                                    {t("excess", { count: position.excess })}
                                </>
                            )}
                        </p>
                        {schedule.canEditCoverage && <CoverageForm key={controls.version} {...controls} position={position} />}
                        <AssignmentList
                            assignments={position.assignments}
                            country={context.church.country}
                            churchId={context.church.id}
                            churchSlug={context.church.slug}
                            scheduleKey={key.data}
                            publishedAt={schedule.publishedAt?.toISOString()}
                            controls={controls}
                            destinations={destinations.filter(({ positionId }) => positionId !== position.positionId)}
                            details={details}
                            canInitiateSwaps={swapEntry.canInitiate}
                            serviceSwapOpen={serviceSwapOpen}
                            swappableByTargetId={swapEntry.swappableByTargetId}
                        />
                        {position.canAssign && <AddPerson {...controls} positionId={position.positionId} />}
                    </li>
                ))}
            </ul>
            {schedule.unresolvedAssignments.length > 0 && (
                <section aria-labelledby="unresolved-assignments" className="space-y-2 rounded-lg border p-4">
                    <h2 id="unresolved-assignments" className="font-semibold">
                        {t("unresolvedAssignments")}
                    </h2>
                    {schedule.unresolvedAssignments.map(({ positionId, name, assignments }) => (
                        <div key={positionId}>
                            <p>{t("positionRemoved", { position: name ?? t("implicitPosition") })}</p>
                            <AssignmentList
                                assignments={assignments}
                                country={context.church.country}
                                controls={controls}
                                destinations={destinations}
                                details={details}
                            />
                        </div>
                    ))}
                </section>
            )}
            {schedule.status === "draft" && schedule.publishBlockers.length > 0 && (
                <section aria-labelledby="publish-blockers" className="space-y-1 rounded-lg bg-secondary p-3 text-secondary-foreground">
                    <h2 id="publish-blockers" className="font-semibold">
                        {t("cannotPublishTitle")}
                    </h2>
                    <ul className="list-disc pl-5 text-sm">
                        {schedule.publishBlockers.map((blocker) => (
                            <li key={blocker}>{t(`blockers.${blocker}`)}</li>
                        ))}
                    </ul>
                </section>
            )}
            {schedule.status === "draft" && schedule.conflicts && schedule.conflicts.length > 0 && (
                <section aria-labelledby="schedule-conflicts" className="space-y-2 rounded-lg border p-4">
                    <div>
                        <h2 id="schedule-conflicts" className="font-semibold">
                            {t("conflictsTitle", { count: schedule.conflicts.length })}
                        </h2>
                        <p className="text-sm text-muted-foreground">{t("conflictsNote")}</p>
                    </div>
                    <ScheduleConflictList items={schedule.conflicts} details={details} />
                </section>
            )}
            {(schedule.canPublish || schedule.canDiscard || schedule.canRemove) && (
                <div className="flex flex-wrap gap-2">
                    {schedule.canPublish && <PublishScheduleButton {...controls} conflictCount={schedule.conflicts?.length ?? 0} />}
                    {schedule.canDiscard && <DiscardDraftButton {...controls} />}
                    {schedule.canRemove && <RemoveScheduleButton {...controls} />}
                </div>
            )}
        </section>
    );
}
