import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { WelcomePhrase } from "@/components/welcome-phrase";
import { listSchedulesQuery, scheduleKeySchema } from "@/features/schedules/schemas";
import { getSchedule } from "@/features/schedules/service";
import { withMessages } from "@/i18n/area-messages";
import { ApiError } from "@/lib/api/errors";
import { can } from "@/lib/auth/permissions";
import { currentChurch } from "../../../current-church";
import { AskAssistant } from "../../../ask-assistant";
import { formatServiceHours } from "../../../services/format-service-hours";
import { CoverageForm } from "../../coverage-form";
import { AddPerson } from "../../staffing-controls";
import { monthOrigin } from "../../month-origin";
import { PositionAssignments, UnresolvedAssignments } from "../../assignment-list";
import { SingleAutoFillDialog } from "../../auto-fill-dialog";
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

async function SchedulePage({ params, searchParams }: Props) {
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
    const details = await conflictDetails(
        context,
        [...schedule.positions, ...schedule.unresolvedAssignments].flatMap(({ assignments }) =>
            assignments.flatMap(({ conflicts }) => conflicts ?? []),
        ),
    );
    const controls = {
        churchId: context.church.id,
        schedule: key.data,
        version: schedule.updatedAt.toISOString(),
    };
    const destinations = schedule.positions.filter(({ canAssign }) => canAssign).map(({ positionId, name }) => ({ positionId, name }));
    const query = listSchedulesQuery.catch(listSchedulesQuery.parse({})).parse(search);
    const back = monthOrigin(query, service.localDate.slice(0, 7));

    return (
        <>
            <section className="space-y-4">
                <Link href={`/${church}/schedules?${back}`} prefetch={false} className={buttonVariants({ variant: "outline" })}>
                    {t("back")}
                </Link>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <h1 className="type-title min-w-0">{ministry.name}</h1>
                        <Badge variant={schedule.status === "published" ? "success" : "outline"}>{t(schedule.status)}</Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <AskAssistant
                            context={context}
                            about={{ subject: "schedule", serviceId: ids.serviceId, ministryId: ids.ministryId }}
                        />
                        {schedule.canAutoFill && (
                            <SingleAutoFillDialog churchId={context.church.id} scheduleKey={key.data} ministryName={ministry.name} />
                        )}
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 font-semibold">{service.name}</p>
                    {service.status === "cancelled" && <Badge variant="destructive">{services("cancelled")}</Badge>}
                    {service.timeStatus === "pending" && <Badge variant="warning">{services("timePending")}</Badge>}
                </div>
                <p className="text-muted-foreground">
                    {format.dateTime(new Date(`${service.localDate}T00:00:00Z`), "text", { timeZone: "UTC" })}
                    {" · "}
                    {formatServiceHours(format, services, service)}
                </p>
                {schedule.confirmationDeadline && (
                    <p className="text-sm text-muted-foreground">
                        {t("confirmBy", {
                            date: format.dateTime(new Date(`${schedule.confirmationDeadline}T00:00:00Z`), "text", { timeZone: "UTC" }),
                        })}
                    </p>
                )}
                {schedule.status === "published" && service.status === "cancelled" && (
                    <p className="rounded-lg bg-secondary p-3 text-secondary-foreground">{t("cancelledScheduleNotice")}</p>
                )}
                {schedule.status === "published" && service.status === "scheduled" && service.timeStatus === "pending" && (
                    <p className="rounded-lg bg-secondary p-3 text-secondary-foreground">{t("timePendingScheduleNotice")}</p>
                )}
                {schedule.planNeedsReview && (
                    <p className="rounded-lg bg-secondary p-3 text-secondary-foreground">{t("planNeedsReview")}</p>
                )}
                <ul className="divide-y rounded-xl bg-card shadow-card dark:ring-1 dark:ring-border">
                    {schedule.positions.map((position) => {
                        const positionName = position.name ?? t("implicitPosition");
                        const headingId = `position-${position.positionId}`;
                        return (
                            <li key={position.positionId} className="p-4">
                                <section aria-labelledby={headingId} className="space-y-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <h2 id={headingId} className="min-w-0 font-semibold">
                                            {positionName}
                                        </h2>
                                        {position.needsReview && <Badge variant="warning">{t("positionsToReview")}</Badge>}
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
                                    {schedule.canEditCoverage && (
                                        <CoverageForm
                                            {...controls}
                                            positionId={position.positionId}
                                            positionName={positionName}
                                            targetOverride={position.targetOverride}
                                        />
                                    )}
                                    <PositionAssignments
                                        assignments={position.assignments}
                                        country={context.church.country}
                                        positionName={positionName}
                                        churchSlug={context.church.slug}
                                        publishedAt={schedule.publishedAt?.toISOString()}
                                        controls={controls}
                                        destinations={destinations.filter(({ positionId }) => positionId !== position.positionId)}
                                        details={details}
                                    />
                                    {position.canAssign && (
                                        <AddPerson
                                            {...controls}
                                            country={context.church.country}
                                            positionId={position.positionId}
                                            positionName={positionName}
                                        />
                                    )}
                                </section>
                            </li>
                        );
                    })}
                </ul>
                {schedule.unresolvedAssignments.length > 0 && (
                    <section aria-labelledby="unresolved-assignments" className="space-y-2 rounded-lg border p-4">
                        <h2 id="unresolved-assignments" className="font-semibold">
                            {t("unresolvedAssignments")}
                        </h2>
                        {schedule.unresolvedAssignments.map(({ positionId, name, assignments }) => {
                            const positionName = name ?? t("implicitPosition");
                            return (
                                <div key={positionId}>
                                    <p>{t("positionRemoved", { position: positionName })}</p>
                                    <UnresolvedAssignments
                                        assignments={assignments}
                                        country={context.church.country}
                                        positionName={positionName}
                                        controls={controls}
                                        destinations={destinations}
                                        details={details}
                                    />
                                </div>
                            );
                        })}
                    </section>
                )}
                {schedule.status === "draft" && schedule.publishBlockers.length > 0 && (
                    <section aria-labelledby="publish-blockers" className="space-y-1 rounded-lg bg-secondary p-3 text-secondary-foreground">
                        <h2 id="publish-blockers" className="font-semibold">
                            {t("cannotPublishTitle")}
                        </h2>
                        <ul className="list-disc pl-5 text-base">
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
            <WelcomePhrase subject="schedules" />
        </>
    );
}

export default withMessages("(app)/[church]/schedules/[serviceId]/[ministryId]/page", SchedulePage);
