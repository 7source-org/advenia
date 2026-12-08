import { Temporal } from "@js-temporal/polyfill";
import type { Prisma } from "@prisma/client";
import type { ChurchContext } from "@/features/churches/service";
import { ministryColorSchema, ministryIconSchema } from "@/features/ministries/schemas";
import { notNotifiedAssignmentIds } from "@/features/notifications/service";
import { isConfirmationOverdue } from "@/features/schedules/deadline";
import { isAwaitingConsent } from "@/features/schedules/drafts";
import { serviceAcceptsResponses } from "@/features/schedules/responses";
import { schedulePeople } from "@/features/persons/service";
import { publishedPositionsSchema, targetOverridesSchema } from "@/features/schedules/schemas";
import { assignmentConflicts, publishBlockersOf, scheduleSelect, type ScheduleRow } from "@/features/schedules/service";
import { servicePositionSelect, toServicePlan } from "@/features/services/plan";
import type { ServicePlanMinistry, ServiceSummary } from "@/features/services/schemas";
import { serviceSummarySelect, toServiceSummary, type ServiceSummaryRow } from "@/features/services/service";
import { can } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import type { HomeMinistryAttention, HomeMinistryHeader, HomePerson } from "./schemas";

export const SERVICE_CHRONOLOGICAL_ORDER = [{ localDate: "asc" }, { startTime: "asc" }, { name: "asc" }, { id: "asc" }] as const;

export function toHomeMinistryHeader({
    id,
    name,
    icon,
    color,
}: {
    id: string;
    name: string;
    icon: string;
    color: string;
}): HomeMinistryHeader {
    return { id, name, icon: ministryIconSchema.parse(icon), color: ministryColorSchema.parse(color) };
}

type Assignment = ScheduleRow["assignments"][number];
type SchedulePeople = Awaited<ReturnType<typeof schedulePeople>>;

function assignmentPerson(assignment: Assignment, people: SchedulePeople): HomePerson | null {
    const person = assignment.link && people.get(assignment.link.personId)?.person;
    return person ? { personId: person.personId, name: person.name, photo: person.photo } : null;
}

function appendPlanningAttention(
    group: HomeMinistryAttention,
    service: ServiceSummary,
    plan: ServicePlanMinistry | undefined,
    schedule: ScheduleRow | undefined,
    people: SchedulePeople,
) {
    if (service.hasStarted) return;
    if (!schedule) {
        if (plan) group.missingOrDraftSchedules.push({ service, status: "absent", scheduleId: null, publishBlockers: [] });
        return;
    }

    const roster = new Map<string, Assignment[]>();
    for (const assignment of schedule.assignments) {
        const position = roster.get(assignment.positionId);
        if (position) position.push(assignment);
        else roster.set(assignment.positionId, [assignment]);
    }
    const scheduleStatus = schedule.status;
    const scheduleId = schedule.id;
    const plannedPositions = plan?.positions ?? [];
    const positionIds = new Set(plannedPositions.map(({ positionId }) => positionId));
    const active = schedule.assignments.filter(({ status }) => status !== "declined");
    if (scheduleStatus === "draft" && plan) {
        group.missingOrDraftSchedules.push({
            service,
            status: "draft",
            scheduleId,
            publishBlockers: publishBlockersOf({
                service,
                plan,
                rosterCount: active.length,
                unresolvedCount: active.filter(({ positionId }) => !positionIds.has(positionId)).length,
            }),
        });
    }

    const overrides = targetOverridesSchema.parse(schedule.targetOverrides ?? {});
    const positions =
        scheduleStatus === "published"
            ? publishedPositionsSchema.parse(schedule.publishedPositions)
            : plannedPositions.map(({ positionId, name, coverage }) => ({ positionId, name, target: overrides[positionId] ?? coverage }));
    for (const { positionId, name: positionName, target } of positions) {
        const assignments = roster.get(positionId) ?? [];
        const filled = assignments.filter(({ status }) => status !== "declined").length;
        const vacancies = Math.max(0, target - filled);
        if (!vacancies) continue;

        const declines =
            scheduleStatus === "published"
                ? assignments
                      .filter(({ status }) => status === "declined")
                      .sort(
                          (a, b) =>
                              (b.respondedAt?.getTime() ?? -Infinity) - (a.respondedAt?.getTime() ?? -Infinity) || b.id.localeCompare(a.id),
                      )
                : [];
        const position = { service, scheduleId, positionId, positionName };
        const remainingVacancies = vacancies - Math.min(vacancies, declines.length);
        if (remainingVacancies > 0) group.vacantPositions.push({ ...position, scheduleStatus, target, filled, remainingVacancies });
        for (const assignment of declines.slice(0, vacancies)) {
            group.declinedAwaitingReplacement.push({
                ...position,
                assignmentId: assignment.id,
                person: assignmentPerson(assignment, people),
                respondedAt: assignment.respondedAt,
            });
        }
    }
}

type LiveSchedule = {
    service: ServiceSummary & Pick<ServiceSummaryRow, "startsAt" | "endsAt">;
    summary: ServiceSummary;
    plan: ServicePlanMinistry | undefined;
    schedule: ScheduleRow;
    group: HomeMinistryAttention;
};

function stillLive({ startsAt, endsAt, startReviewUntil }: ServiceSummaryRow, now: Date) {
    if (startsAt && endsAt) return endsAt > now;
    return (startReviewUntil !== null && startReviewUntil > now) || (endsAt === null && startsAt !== null && startsAt > now);
}

async function appendLiveAttention(
    tx: Prisma.TransactionClient,
    context: ChurchContext,
    entries: LiveSchedule[],
    people: SchedulePeople,
    now: Date,
) {
    const awaiting = ({ link }: Assignment) => link !== null && isAwaitingConsent(context.church.requireConsent, link.consentState);
    const acceptsResponses = ({ service, schedule }: LiveSchedule) =>
        schedule.status === "published" && serviceAcceptsResponses(service, now);
    const notificationCandidates = entries
        .filter(acceptsResponses)
        .flatMap(({ schedule }) =>
            schedule.assignments
                .filter((assignment) => assignment.status !== "declined" && assignment.link && !awaiting(assignment))
                .map(({ id }) => id),
        );
    const retiredIds = new Set(
        entries.flatMap(({ plan, schedule }) => {
            if (schedule.status === "published") return [];
            const planned = new Set(plan?.positions.map(({ positionId }) => positionId));
            return schedule.assignments
                .filter(({ positionId, status }) => status !== "declined" && !planned.has(positionId))
                .map(({ positionId }) => positionId);
        }),
    );
    const churchId = context.church.id;
    const [conflicts, failures, retired] = await Promise.all([
        assignmentConflicts(
            tx,
            churchId,
            entries.map(({ service, schedule }) => ({ service, roster: schedule.assignments })),
            now,
        ),
        notNotifiedAssignmentIds(tx, notificationCandidates),
        retiredIds.size
            ? tx.position.findMany({
                  where: { id: { in: [...retiredIds] }, ministry: { churchId, ...notDeleted } },
                  select: { id: true, name: true },
              })
            : [],
    ]);
    const queued = failures.size
        ? await tx.pendingNotification.findMany({
              where: { churchId, kind: "assignments", assignmentIds: { hasSome: [...failures] } },
              select: { assignmentIds: true },
          })
        : [];
    for (const { assignmentIds } of queued) {
        for (const id of assignmentIds) failures.delete(id);
    }
    const retiredNames = new Map(retired.map(({ id, name }) => [id, name]));
    const instant = Temporal.Instant.fromEpochMilliseconds(now.getTime());
    for (const entry of entries) {
        const { service, summary, plan, schedule, group } = entry;
        const { id: scheduleId, status: scheduleStatus, confirmationDeadlineDate: confirmationDeadline } = schedule;
        const positions =
            scheduleStatus === "published" ? publishedPositionsSchema.parse(schedule.publishedPositions) : (plan?.positions ?? []);
        const positionNames = new Map(positions.map(({ positionId, name }) => [positionId, name]));
        const canRespond = acceptsResponses(entry);
        const today = instant.toZonedDateTimeISO(service.timeZone).toPlainDate();
        const daysUntil = today.until(Temporal.PlainDate.from(service.localDate), { largestUnit: "days" }).days;
        const overdue = isConfirmationOverdue(confirmationDeadline, service.timeZone, now);
        const needsFollowUp = canRespond && (confirmationDeadline === null ? daysUntil <= 7 : overdue);

        for (const assignment of schedule.assignments) {
            if (assignment.status === "declined") continue;
            const { id: assignmentId, positionId } = assignment;
            const positionName = positionNames.has(positionId) ? positionNames.get(positionId)! : (retiredNames.get(positionId) ?? null);
            const item = {
                service: summary,
                scheduleId,
                assignmentId,
                positionId,
                positionName,
                person: assignmentPerson(assignment, people),
            };
            const marks = conflicts.get(assignmentId);
            if (marks?.length) group.conflicts.push({ ...item, scheduleStatus, conflicts: marks });
            if (awaiting(assignment)) {
                group.awaitingConsent.push({ ...item, scheduleStatus });
                continue;
            }
            if (needsFollowUp && assignment.status === "pending") {
                group.pendingFollowUp.push({ ...item, confirmationDeadline, overdue, daysUntil });
            }
            if (failures.has(assignmentId)) group.notNotified.push(item);
        }
    }
}

export async function loadMinistryAttention(
    context: ChurchContext,
    { today, through, now }: { today: Temporal.PlainDate; through: Temporal.PlainDate; now: Date },
): Promise<HomeMinistryAttention[]> {
    return db.$transaction(
        async (tx) => {
            const ownLeaders = { ...notDeleted, linkId: context.link?.id ?? "", link: { active: true } };
            const ministries = await tx.ministry.findMany({
                where: {
                    churchId: context.church.id,
                    ...notDeleted,
                    ...(!can(context, "church:administer") && { leaders: { some: ownLeaders } }),
                },
                select: { id: true, name: true, icon: true, color: true, leaders: { where: ownLeaders, select: { id: true }, take: 1 } },
                orderBy: [{ nameKey: "asc" }, { id: "asc" }],
            });
            if (!ministries.length) return [];

            const scoped = { ...notDeleted, ministryId: { in: ministries.map(({ id }) => id) } };
            const rows = await tx.service.findMany({
                where: {
                    churchId: context.church.id,
                    ...notDeleted,
                    cancelledAt: null,
                    pausedAt: null,
                    AND: [
                        {
                            OR: [
                                { localDate: { gte: today.toString(), lte: through.toString() } },
                                { localDate: today.subtract({ days: 1 }).toString(), endsNextDay: true, endsAt: { gt: now } },
                            ],
                        },
                        { OR: [{ positions: { some: scoped } }, { schedules: { some: scoped } }] },
                    ],
                },
                select: {
                    ...serviceSummarySelect,
                    positions: { where: scoped, select: servicePositionSelect },
                    schedules: { where: scoped, select: { ...scheduleSelect, ministryId: true } },
                },
                orderBy: [...SERVICE_CHRONOLOGICAL_ORDER],
            });

            const personIds = new Set(
                rows.flatMap(({ schedules }) =>
                    schedules.flatMap(({ assignments }) => assignments.flatMap(({ link }) => (link ? [link.personId] : []))),
                ),
            );
            const people = await schedulePeople(tx, context, [...personIds], { manages: true, includeContacts: false });
            const groups = new Map(
                ministries.map((ministry): [string, HomeMinistryAttention] => [
                    ministry.id,
                    {
                        ministry: toHomeMinistryHeader(ministry),
                        isOwnLed: ministry.leaders.length > 0,
                        missingOrDraftSchedules: [],
                        vacantPositions: [],
                        declinedAwaitingReplacement: [],
                        pendingFollowUp: [],
                        conflicts: [],
                        notNotified: [],
                        awaitingConsent: [],
                    },
                ]),
            );

            const live: LiveSchedule[] = [];
            const firstDate = today.toString();
            for (const row of rows) {
                const service = toServiceSummary(row, now);
                const plans = new Map(toServicePlan(row.positions).map((plan) => [plan.ministryId, plan]));
                const schedules = new Map(row.schedules.map((schedule) => [schedule.ministryId, schedule]));
                for (const id of new Set([...plans.keys(), ...schedules.keys()])) {
                    const group = groups.get(id)!;
                    const plan = plans.get(id);
                    const schedule = schedules.get(id);
                    if (row.localDate >= firstDate) appendPlanningAttention(group, service, plan, schedule, people);
                    if (schedule && stillLive(row, now)) {
                        live.push({
                            service: { ...service, startsAt: row.startsAt, endsAt: row.endsAt },
                            summary: service,
                            plan,
                            schedule,
                            group,
                        });
                    }
                }
            }

            await appendLiveAttention(tx, context, live, people, now);
            return [...groups.values()]
                .filter(
                    ({
                        missingOrDraftSchedules,
                        vacantPositions,
                        declinedAwaitingReplacement,
                        pendingFollowUp,
                        conflicts,
                        notNotified,
                        awaitingConsent,
                    }) =>
                        missingOrDraftSchedules.length ||
                        vacantPositions.length ||
                        declinedAwaitingReplacement.length ||
                        pendingFollowUp.length ||
                        conflicts.length ||
                        notNotified.length ||
                        awaitingConsent.length,
                )
                .sort((a, b) => Number(b.isOwnLed) - Number(a.isOwnLed));
        },
        { isolationLevel: "RepeatableRead" },
    );
}
