import type { Temporal } from "@js-temporal/polyfill";
import type { ChurchContext } from "@/features/churches/service";
import { ministryColorSchema, ministryIconSchema } from "@/features/ministries/schemas";
import { schedulePeople } from "@/features/persons/service";
import { publishedPositionsSchema, targetOverridesSchema } from "@/features/schedules/schemas";
import { publishBlockersOf, scheduleSelect, type ScheduleRow } from "@/features/schedules/service";
import { servicePositionSelect, toServicePlan } from "@/features/services/plan";
import type { ServicePlanMinistry, ServiceSummary } from "@/features/services/schemas";
import { serviceSummarySelect, toServiceSummary } from "@/features/services/service";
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
                    localDate: { gte: today.toString(), lte: through.toString() },
                    OR: [{ positions: { some: scoped } }, { schedules: { some: scoped } }],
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
                    schedules.flatMap(({ assignments }) =>
                        assignments.flatMap(({ link, status }) => (link && status === "declined" ? [link.personId] : [])),
                    ),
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

            for (const row of rows) {
                const service = toServiceSummary(row, now);
                const plans = new Map(toServicePlan(row.positions).map((plan) => [plan.ministryId, plan]));
                const schedules = new Map(row.schedules.map((schedule) => [schedule.ministryId, schedule]));
                for (const id of new Set([...plans.keys(), ...schedules.keys()])) {
                    appendPlanningAttention(groups.get(id)!, service, plans.get(id), schedules.get(id), people);
                }
            }

            return [...groups.values()]
                .filter(
                    ({ missingOrDraftSchedules, vacantPositions, declinedAwaitingReplacement }) =>
                        missingOrDraftSchedules.length || vacantPositions.length || declinedAwaitingReplacement.length,
                )
                .sort((a, b) => Number(b.isOwnLed) - Number(a.isOwnLed));
        },
        { isolationLevel: "RepeatableRead" },
    );
}
