import { createHash } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import { Prisma } from "@prisma/client";
import { type ChurchContext, resolveChurchContext } from "@/features/churches/service";
import { lockChurch, schedulePeople } from "@/features/persons/service";
import { lockServicePlanning, serviceOrder } from "@/features/services/plan";
import type { Service, ServicePlanMinistry } from "@/features/services/schemas";
import { prepareServiceMonth, reconcileServiceIfOutdated, serviceSelect, serviceWhere, toService } from "@/features/services/service";
import { unavailabilitiesHolding } from "@/features/unavailability/conflicts";
import { nextUpdatedAt } from "@/lib/api/concurrency";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import { authorize } from "@/lib/auth/authorize";
import { can, ministryRolesOf } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import {
    type AutoFillEngineCandidate,
    type AutoFillEngineExistingAssignment,
    type AutoFillEngineService,
    type AutoFillEngineTarget,
    type AutoFillEngineUnavailability,
    type AutoFillProposedAssignment,
    runAutoFillEngine,
} from "./auto-fill-engine";
import {
    type ApplyMonthAutoFillInput,
    type ApplySingleAutoFillInput,
    type AutoFillPreview,
    type AutoFillProposalGroup,
    type AutoFillResult,
    type MonthAutoFillPreviewQuery,
    type ScheduleKey,
    type SingleAutoFillPreviewQuery,
    targetOverridesSchema,
} from "./schemas";

type Tx = Prisma.TransactionClient;

export type ManagedMinistryRef = {
    ministryId: string;
    name: string;
    nameKey: string;
};

type ExistingScheduleSummary = {
    id: string;
    serviceId: string;
    ministryId: string;
    status: "draft" | "published";
    targetOverrides: Record<string, number>;
    updatedAt: Date;
    assignments: { id: string; positionId: string; linkId: string | null; status: "draft" | "pending" | "confirmed" | "declined" }[];
};

export type ComputedAutoFillPlan = {
    preview: AutoFillPreview;
    proposed: AutoFillProposedAssignment[];
    existingSchedulesByKey: Map<string, ExistingScheduleSummary>;
    servicesById: Map<string, Service>;
};

const scheduleNotFound = () => ApiError.notFound("This Ministry has no plan at this Service", "SCHEDULE_PLAN_NOT_FOUND");

function serviceSummary({ id, name, localDate, startTime, endTime, endsNextDay, timeZone, status, timeStatus, hasStarted }: Service) {
    return { id, name, localDate, startTime, endTime, endsNextDay, timeZone, status, timeStatus, hasStarted };
}

function toEngineService(service: Service): AutoFillEngineService {
    return {
        id: service.id,
        name: service.name,
        localDate: service.localDate,
        startTime: service.startTime,
        endTime: service.endTime,
        endsNextDay: service.endsNextDay,
        status: service.status,
        timeStatus: service.timeStatus,
        hasStarted: service.hasStarted,
    };
}

async function requireManagedMinistry(tx: Tx, context: ChurchContext, ministryId: string): Promise<ManagedMinistryRef> {
    const ministry = await tx.ministry.findFirst({
        where: { id: ministryId, churchId: context.church.id, ...notDeleted },
        select: {
            id: true,
            name: true,
            nameKey: true,
            leaders: { where: { ...notDeleted, linkId: context.link?.id ?? "", link: { active: true } }, select: { id: true }, take: 1 },
        },
    });
    if (!ministry) throw scheduleNotFound();
    const subject = { ministryRoles: ministryRolesOf(context.churchRoles, ministry.leaders.length > 0) };
    authorize(subject, "ministry:manage-schedules");
    return { ministryId: ministry.id, name: ministry.name, nameKey: ministry.nameKey };
}

async function loadSingleServiceAndPlan(
    tx: Tx,
    context: ChurchContext,
    key: ScheduleKey,
): Promise<{ service: Service; plan: ServicePlanMinistry }> {
    const row = await tx.service.findFirst({ where: serviceWhere(context, key.serviceId), select: serviceSelect });
    if (!row) throw scheduleNotFound();
    const service = toService(row);
    const plan = service.ministries.find((ministry) => ministry.ministryId === key.ministryId);
    if (!plan) throw scheduleNotFound();
    return { service, plan };
}

export async function computeAutoFillPlan(
    tx: Tx,
    context: ChurchContext,
    params: {
        scope: "single" | "month";
        month: string | null;
        singleService: Service | null;
        services: readonly Service[];
        ministries: readonly ManagedMinistryRef[];
        windowStart: string;
        windowEnd: string;
        variant: number;
    },
): Promise<ComputedAutoFillPlan> {
    const { scope, month, singleService, services, ministries, windowStart, windowEnd, variant } = params;
    const ministryById = new Map(ministries.map((m) => [m.ministryId, m]));
    const targetMinistryIds = ministries.map((m) => m.ministryId);
    const targetServiceIds = services.map((s) => s.id);
    const servicesById = new Map(services.map((s) => [s.id, s]));

    // 1. Load existing Schedules for target (serviceId, ministryId) pairs.
    const scheduleRows =
        targetServiceIds.length && targetMinistryIds.length
            ? await tx.schedule.findMany({
                  where: { ...notDeleted, serviceId: { in: targetServiceIds }, ministryId: { in: targetMinistryIds } },
                  select: {
                      id: true,
                      serviceId: true,
                      ministryId: true,
                      status: true,
                      targetOverrides: true,
                      updatedAt: true,
                      assignments: {
                          where: { ...notDeleted, status: { not: "declined" } },
                          select: { id: true, positionId: true, linkId: true, status: true },
                          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
                      },
                  },
                  orderBy: [{ serviceId: "asc" }, { ministryId: "asc" }],
              })
            : [];

    const existingSchedulesByKey = new Map<string, ExistingScheduleSummary>();
    for (const row of scheduleRows) {
        existingSchedulesByKey.set(`${row.serviceId}:${row.ministryId}`, {
            id: row.id,
            serviceId: row.serviceId,
            ministryId: row.ministryId,
            status: row.status,
            targetOverrides: targetOverridesSchema.parse(row.targetOverrides ?? {}),
            updatedAt: row.updatedAt,
            assignments: row.assignments,
        });
    }

    // 2. Load candidate pools for target Ministries (active, non-guest Links serving in each Ministry).
    const ministryPeopleRows = targetMinistryIds.length
        ? await tx.ministryPerson.findMany({
              where: {
                  ...notDeleted,
                  ministryId: { in: targetMinistryIds },
                  link: { churchId: context.church.id, active: true, guest: false },
              },
              select: {
                  ministryId: true,
                  allPositions: true,
                  linkId: true,
                  link: {
                      select: {
                          id: true,
                          personId: true,
                          active: true,
                          guest: true,
                          consentState: true,
                      },
                  },
                  positions: {
                      where: { position: { archivedAt: null } },
                      select: { positionId: true },
                      orderBy: { positionId: "asc" },
                  },
              },
              orderBy: [{ ministryId: "asc" }, { linkId: "asc" }],
          })
        : [];

    const uniquePersonIds = [...new Set(ministryPeopleRows.map(({ link }) => link.personId))];
    const peopleMap = uniquePersonIds.length
        ? await schedulePeople(tx, context, uniquePersonIds, { manages: true, includeContacts: false })
        : new Map();

    const candidates: AutoFillEngineCandidate[] = [];
    for (const row of ministryPeopleRows) {
        const personEntry = peopleMap.get(row.link.personId);
        if (!personEntry?.person) continue;
        candidates.push({
            ministryId: row.ministryId,
            linkId: row.linkId,
            personId: row.link.personId,
            personName: personEntry.person.name,
            active: row.link.active,
            guest: row.link.guest,
            awaitingConsent: personEntry.awaitingConsent,
            allPositions: row.allPositions,
            activePositionIds: row.positions.map(({ positionId }) => positionId),
        });
    }

    const poolLinkIds = [...new Set(candidates.map(({ linkId }) => linkId))].toSorted();

    // 3. Load Unavailabilities and active Assignments across [windowStart - 90d, windowEnd + 1d] for all pool Links.
    const lookbackStart = Temporal.PlainDate.from(windowStart).subtract({ days: 90 }).toString();
    const assignmentQueryEnd = Temporal.PlainDate.from(windowEnd).add({ days: 1 }).toString();
    const minServiceDate = services.length ? services[0]!.localDate : windowStart;

    const [holdingMap, assignmentRows] =
        poolLinkIds.length && services.length
            ? await Promise.all([
                  unavailabilitiesHolding(tx, { churchId: context.church.id, linkIds: poolLinkIds, from: minServiceDate }),
                  tx.assignment.findMany({
                      where: {
                          ...notDeleted,
                          status: { not: "declined" },
                          linkId: { in: poolLinkIds },
                          link: { churchId: context.church.id, active: true },
                          schedule: {
                              ...notDeleted,
                              ministry: notDeleted,
                              service: {
                                  churchId: context.church.id,
                                  ...notDeleted,
                                  cancelledAt: null,
                                  pausedAt: null,
                                  localDate: { gte: lookbackStart, lte: assignmentQueryEnd },
                              },
                          },
                      },
                      select: {
                          id: true,
                          linkId: true,
                          scheduleId: true,
                          positionId: true,
                          status: true,
                          schedule: {
                              select: {
                                  ministryId: true,
                                  service: {
                                      select: {
                                          id: true,
                                          localDate: true,
                                          startTime: true,
                                          endTime: true,
                                          endsNextDay: true,
                                          startsAt: true,
                                          endsAt: true,
                                      },
                                  },
                              },
                          },
                      },
                      orderBy: [
                          { schedule: { service: { localDate: "asc" } } },
                          { schedule: { service: { startTime: "asc" } } },
                          { id: "asc" },
                      ],
                  }),
              ])
            : [new Map(), []];

    const unavailabilities: AutoFillEngineUnavailability[] = [];
    for (const linkId of poolLinkIds) {
        const list = holdingMap.get(linkId)?.unavailabilities ?? [];
        for (const unavailability of list) {
            unavailabilities.push({ linkId, unavailability });
        }
    }

    const existingAssignments: AutoFillEngineExistingAssignment[] = assignmentRows.map((row) => ({
        linkId: row.linkId!,
        serviceId: row.schedule.service.id,
        ministryId: row.schedule.ministryId,
        status: row.status,
        service: {
            id: row.schedule.service.id,
            localDate: row.schedule.service.localDate,
            startTime: row.schedule.service.startTime,
            endTime: row.schedule.service.endTime,
            endsNextDay: row.schedule.service.endsNextDay,
            status: "scheduled",
            timeStatus: row.schedule.service.startsAt && row.schedule.service.endsAt ? "resolved" : "pending",
        },
    }));

    // 4. Build normalized targets for the pure engine.
    const targets: AutoFillEngineTarget[] = [];
    for (const service of services) {
        for (const plan of service.ministries) {
            const ministry = ministryById.get(plan.ministryId);
            if (!ministry) continue;
            const existing = existingSchedulesByKey.get(`${service.id}:${plan.ministryId}`);
            const activeCountByPosition = new Map<string, number>();
            for (const assignment of existing?.assignments ?? []) {
                activeCountByPosition.set(assignment.positionId, (activeCountByPosition.get(assignment.positionId) ?? 0) + 1);
            }
            targets.push({
                serviceId: service.id,
                ministryId: plan.ministryId,
                ministryName: ministry.name,
                ministryNameKey: ministry.nameKey,
                scheduleStatus: existing?.status ?? "absent",
                positions: plan.positions.map((pos) => ({
                    positionId: pos.positionId,
                    positionName: pos.name,
                    implicit: pos.implicit,
                    needsReview: pos.needsReview,
                    effectiveTarget: existing?.targetOverrides[pos.positionId] ?? pos.coverage,
                    existingActiveCount: activeCountByPosition.get(pos.positionId) ?? 0,
                })),
            });
        }
    }

    // 5. Compute canonical state fingerprint (SHA-256).
    const fingerprint = createHash("sha256")
        .update(
            JSON.stringify({
                scope,
                month,
                singleServiceId: singleService?.id ?? null,
                variant,
                requireConsent: context.church.requireConsent,
                ministries: ministries.map(({ ministryId, name }) => ({ ministryId, name })),
                services: services.map((service) => ({
                    id: service.id,
                    localDate: service.localDate,
                    startTime: service.startTime,
                    endTime: service.endTime,
                    endsNextDay: service.endsNextDay,
                    status: service.status,
                    timeStatus: service.timeStatus,
                    hasStarted: service.hasStarted,
                    updatedAt: service.updatedAt.toISOString(),
                    plans: service.ministries
                        .filter(({ ministryId }) => ministryById.has(ministryId))
                        .map(({ ministryId, positions }) => ({
                            ministryId,
                            positions: positions.map(({ positionId, name, implicit, needsReview, coverage }) => ({
                                positionId,
                                name,
                                implicit,
                                needsReview,
                                coverage,
                            })),
                        })),
                })),
                schedules: scheduleRows.map((row) => ({
                    id: row.id,
                    serviceId: row.serviceId,
                    ministryId: row.ministryId,
                    status: row.status,
                    targetOverrides: targetOverridesSchema.parse(row.targetOverrides ?? {}),
                    updatedAt: row.updatedAt.toISOString(),
                    assignments: row.assignments.map(({ id, positionId, linkId, status }) => ({ id, positionId, linkId, status })),
                })),
                candidates: ministryPeopleRows.map((row) => ({
                    ministryId: row.ministryId,
                    linkId: row.linkId,
                    personId: row.link.personId,
                    active: row.link.active,
                    guest: row.link.guest,
                    consentState: row.link.consentState,
                    allPositions: row.allPositions,
                    activePositionIds: row.positions.map(({ positionId }) => positionId),
                })),
                unavailabilities: unavailabilities.map(({ linkId, unavailability }) => ({
                    linkId,
                    ...unavailability,
                })),
                existingAssignments: assignmentRows.map((row) => ({
                    id: row.id,
                    linkId: row.linkId,
                    scheduleId: row.scheduleId,
                    serviceId: row.schedule.service.id,
                    ministryId: row.schedule.ministryId,
                    positionId: row.positionId,
                    status: row.status,
                    localDate: row.schedule.service.localDate,
                    startTime: row.schedule.service.startTime,
                    endTime: row.schedule.service.endTime,
                    endsNextDay: row.schedule.service.endsNextDay,
                    timeStatus: row.schedule.service.startsAt && row.schedule.service.endsAt ? "resolved" : "pending",
                })),
            }),
        )
        .digest("hex");

    // 6. Execute pure allocation engine.
    const engineResult = runAutoFillEngine({
        variant,
        windowStart,
        windowEnd,
        services: services.map(toEngineService),
        targets,
        candidates,
        unavailabilities,
        existingAssignments,
    });

    // 7. Group proposed items by Service and Ministry in chronological/canonical order.
    const groupMap = new Map<string, AutoFillProposalGroup>();
    const proposals: AutoFillProposalGroup[] = [];
    for (const item of engineResult.proposed) {
        const groupKey = `${item.serviceId}:${item.ministryId}`;
        let group = groupMap.get(groupKey);
        if (!group) {
            const service = servicesById.get(item.serviceId)!;
            group = {
                service: serviceSummary(service),
                ministry: { ministryId: item.ministryId, name: item.ministryName },
                assignments: [],
            };
            groupMap.set(groupKey, group);
            proposals.push(group);
        }
        group.assignments.push({
            positionId: item.positionId,
            positionName: item.positionName,
            personId: item.personId,
            personName: item.personName,
            awaitingConsent: item.awaitingConsent,
            sameDayWarning: item.sameDayWarning,
        });
    }

    const unfilled = engineResult.unfilled.map((item) => ({
        serviceId: item.serviceId,
        service: serviceSummary(servicesById.get(item.serviceId)!),
        ministryId: item.ministryId,
        ministryName: item.ministryName,
        positionId: item.positionId,
        positionName: item.positionName,
        count: item.count,
        reason: item.reason,
    }));

    const skipped = engineResult.skipped.map((item) => ({
        serviceId: item.serviceId,
        service: serviceSummary(servicesById.get(item.serviceId)!),
        ministryId: item.ministryId,
        ministryName: item.ministryName,
        positionId: item.positionId,
        positionName: item.positionName,
        reason: item.reason,
    }));

    const unfilledCount = unfilled.reduce((sum, item) => sum + item.count, 0);

    const preview: AutoFillPreview = {
        scope,
        month,
        service: singleService ? serviceSummary(singleService) : null,
        ministries: ministries.map(({ ministryId, name }) => ({ ministryId, name })),
        variant,
        fingerprint,
        proposals,
        unfilled,
        skipped,
        proposedCount: engineResult.proposed.length,
        unfilledCount,
        skippedCount: skipped.length,
    };

    return { preview, proposed: engineResult.proposed, existingSchedulesByKey, servicesById };
}

export async function applyComputedAutoFill(
    tx: Tx,
    context: ChurchContext,
    computed: ComputedAutoFillPlan,
    expectedFingerprint: string,
    auditScope: { scope: "single"; serviceId: string } | { scope: "month"; month: string },
): Promise<AutoFillResult> {
    if (computed.preview.fingerprint !== expectedFingerprint) {
        throw ApiError.conflict(
            "The schedule state changed since your preview. Review the updated preview before applying.",
            "SCHEDULE_PREVIEW_STALE",
            { preview: computed.preview },
        );
    }

    if (computed.proposed.length === 0) {
        return {
            appliedSchedules: [],
            addedCount: 0,
            unfilledCount: computed.preview.unfilledCount,
        };
    }

    // Group proposed additions by (serviceId, ministryId) in deterministic order.
    const grouped = new Map<string, { serviceId: string; ministryId: string; items: AutoFillProposedAssignment[] }>();
    for (const item of computed.proposed) {
        const key = `${item.serviceId}:${item.ministryId}`;
        const group = grouped.get(key);
        if (group) group.items.push(item);
        else grouped.set(key, { serviceId: item.serviceId, ministryId: item.ministryId, items: [item] });
    }

    // Compute a strictly advancing updatedAt across all affected Services and Schedules.
    let maxUpdatedAtMs = 0;
    for (const { serviceId, ministryId } of grouped.values()) {
        const serviceUpdated = computed.servicesById.get(serviceId)?.updatedAt.getTime() ?? 0;
        const scheduleUpdated = computed.existingSchedulesByKey.get(`${serviceId}:${ministryId}`)?.updatedAt.getTime() ?? 0;
        maxUpdatedAtMs = Math.max(maxUpdatedAtMs, serviceUpdated, scheduleUpdated);
    }
    const updatedAt = nextUpdatedAt(new Date(maxUpdatedAtMs));

    const missingToCreate: { serviceId: string; ministryId: string }[] = [];
    const existingIdsToTouch: string[] = [];
    const scheduleIdByKey = new Map<string, string>();

    for (const [key, { serviceId, ministryId }] of grouped) {
        const existing = computed.existingSchedulesByKey.get(key);
        if (existing) {
            scheduleIdByKey.set(key, existing.id);
            existingIdsToTouch.push(existing.id);
        } else {
            missingToCreate.push({ serviceId, ministryId });
        }
    }

    if (missingToCreate.length) {
        const created = await tx.schedule.createManyAndReturn({
            data: missingToCreate.map(({ serviceId, ministryId }) => ({
                serviceId,
                ministryId,
                status: "draft",
                updatedAt,
            })),
            select: { id: true, serviceId: true, ministryId: true },
        });
        for (const row of created) {
            scheduleIdByKey.set(`${row.serviceId}:${row.ministryId}`, row.id);
        }
    }

    if (existingIdsToTouch.length) {
        await tx.schedule.updateMany({
            where: { id: { in: existingIdsToTouch }, ...notDeleted },
            data: { updatedAt },
        });
    }

    await tx.assignment.createMany({
        data: computed.proposed.map((item) => ({
            scheduleId: scheduleIdByKey.get(`${item.serviceId}:${item.ministryId}`)!,
            linkId: item.linkId,
            positionId: item.positionId,
            status: "draft",
        })),
    });

    const appliedSchedules = [...grouped.entries()].map(([key, { serviceId, ministryId, items }]) => ({
        scheduleId: scheduleIdByKey.get(key)!,
        serviceId,
        ministryId,
        addedCount: items.length,
    }));

    const appliedMinistryIds = [...new Set(appliedSchedules.map(({ ministryId }) => ministryId))];
    await audit(
        {
            action: "schedule.autoFilled",
            entity: "schedule",
            ...(auditScope.scope === "single" && { entityId: appliedSchedules[0]!.scheduleId }),
            userId: context.actor.userId,
            churchId: context.church.id,
            metadata: {
                ...(auditScope.scope === "single"
                    ? { scope: "single", serviceId: auditScope.serviceId }
                    : { scope: "month", month: auditScope.month }),
                ministryIds: appliedMinistryIds,
                scheduleCount: appliedSchedules.length,
                assignmentCount: computed.proposed.length,
                unfilledCount: computed.preview.unfilledCount,
            },
        },
        tx,
    );

    return {
        appliedSchedules,
        addedCount: computed.proposed.length,
        unfilledCount: computed.preview.unfilledCount,
    };
}

/** Previews an automatic Draft staffing proposal for one Service and one Ministry. */
export async function previewSingleScheduleAutoFill(
    context: ChurchContext,
    key: ScheduleKey,
    query: SingleAutoFillPreviewQuery,
): Promise<AutoFillPreview> {
    authorize(context, "church:services");
    await reconcileServiceIfOutdated(context, key.serviceId);
    return db.$transaction(
        async (tx) => {
            const currentContext = await resolveChurchContext(context.actor, { id: context.church.id }, tx);
            authorize(currentContext, "church:services");
            const ministry = await requireManagedMinistry(tx, currentContext, key.ministryId);
            const { service } = await loadSingleServiceAndPlan(tx, currentContext, key);
            const computed = await computeAutoFillPlan(tx, currentContext, {
                scope: "single",
                month: null,
                singleService: service,
                services: [service],
                ministries: [ministry],
                windowStart: service.localDate,
                windowEnd: service.localDate,
                variant: query.variant,
            });
            return computed.preview;
        },
        { isolationLevel: "RepeatableRead" },
    );
}

/** Applies a previewed automatic Draft staffing proposal for one Service and one Ministry under canonical locks. */
export async function applySingleScheduleAutoFill(
    context: ChurchContext,
    key: ScheduleKey,
    input: ApplySingleAutoFillInput,
): Promise<AutoFillResult> {
    authorize(context, "church:services");
    await reconcileServiceIfOutdated(context, key.serviceId);
    return db.$transaction(async (tx) => {
        await lockServicePlanning(tx, context.church.id);
        await lockChurch(tx, context.church.id);
        const currentContext = await resolveChurchContext(context.actor, { id: context.church.id }, tx);
        authorize(currentContext, "church:services");
        const ministry = await requireManagedMinistry(tx, currentContext, key.ministryId);
        const { service } = await loadSingleServiceAndPlan(tx, currentContext, key);
        const computed = await computeAutoFillPlan(tx, currentContext, {
            scope: "single",
            month: null,
            singleService: service,
            services: [service],
            ministries: [ministry],
            windowStart: service.localDate,
            windowEnd: service.localDate,
            variant: input.variant,
        });
        return applyComputedAutoFill(tx, currentContext, computed, input.fingerprint, {
            scope: "single",
            serviceId: service.id,
        });
    });
}

/** Resolves the Ministries the caller may manage in this Church (reused by monthly auto-fill). */
export async function listManagedMinistries(tx: Tx, context: ChurchContext, ministryId?: string): Promise<ManagedMinistryRef[]> {
    if (ministryId) {
        return [await requireManagedMinistry(tx, context, ministryId)];
    }
    const rows = await tx.ministry.findMany({
        where: { churchId: context.church.id, ...notDeleted },
        select: {
            id: true,
            name: true,
            nameKey: true,
            leaders: { where: { ...notDeleted, linkId: context.link?.id ?? "", link: { active: true } }, select: { id: true }, take: 1 },
        },
        orderBy: [{ nameKey: "asc" }, { id: "asc" }],
    });
    const managed = rows
        .filter(({ leaders }) =>
            can({ ministryRoles: ministryRolesOf(context.churchRoles, leaders.length > 0) }, "ministry:manage-schedules"),
        )
        .map(({ id, name, nameKey }) => ({ ministryId: id, name, nameKey }));
    if (!managed.length) {
        throw ApiError.forbidden("Missing permission to manage Schedules in any Ministry");
    }
    return managed;
}

function monthWindow(month: string): { windowStart: string; windowEnd: string } {
    const ym = Temporal.PlainYearMonth.from(month);
    return {
        windowStart: ym.toPlainDate({ day: 1 }).toString(),
        windowEnd: ym.toPlainDate({ day: ym.daysInMonth }).toString(),
    };
}

async function loadMonthServicesForMinistries(
    tx: Tx,
    monthWhere: Prisma.ServiceWhereInput,
    targetMinistryIds: readonly string[],
): Promise<Service[]> {
    if (!targetMinistryIds.length) return [];
    const rows = await tx.service.findMany({
        where: {
            ...monthWhere,
            ...notDeleted,
            positions: { some: { ...notDeleted, ministryId: { in: [...targetMinistryIds] } } },
        },
        select: serviceSelect,
        orderBy: serviceOrder,
    });
    return rows.map(toService);
}

/** Previews an automatic Draft staffing proposal for a month (one Ministry or every Ministry the caller manages). */
export async function previewMonthSchedulesAutoFill(context: ChurchContext, query: MonthAutoFillPreviewQuery): Promise<AutoFillPreview> {
    authorize(context, "church:services");
    const { month, where: monthWhere } = await prepareServiceMonth(context, query.month);
    const { windowStart, windowEnd } = monthWindow(month);
    return db.$transaction(
        async (tx) => {
            const currentContext = await resolveChurchContext(context.actor, { id: context.church.id }, tx);
            authorize(currentContext, "church:services");
            const ministries = await listManagedMinistries(tx, currentContext, query.ministryId);
            const services = await loadMonthServicesForMinistries(
                tx,
                monthWhere,
                ministries.map(({ ministryId }) => ministryId),
            );
            const computed = await computeAutoFillPlan(tx, currentContext, {
                scope: "month",
                month,
                singleService: null,
                services,
                ministries,
                windowStart,
                windowEnd,
                variant: query.variant,
            });
            return computed.preview;
        },
        { isolationLevel: "RepeatableRead" },
    );
}

/** Applies a previewed monthly automatic Draft staffing proposal atomically under canonical locks. */
export async function applyMonthSchedulesAutoFill(context: ChurchContext, input: ApplyMonthAutoFillInput): Promise<AutoFillResult> {
    authorize(context, "church:services");
    const { month, where: monthWhere } = await prepareServiceMonth(context, input.month);
    const { windowStart, windowEnd } = monthWindow(month);
    return db.$transaction(async (tx) => {
        await lockServicePlanning(tx, context.church.id);
        await lockChurch(tx, context.church.id);
        const currentContext = await resolveChurchContext(context.actor, { id: context.church.id }, tx);
        authorize(currentContext, "church:services");
        const ministries = await listManagedMinistries(tx, currentContext, input.ministryId);
        const services = await loadMonthServicesForMinistries(
            tx,
            monthWhere,
            ministries.map(({ ministryId }) => ministryId),
        );
        const computed = await computeAutoFillPlan(tx, currentContext, {
            scope: "month",
            month,
            singleService: null,
            services,
            ministries,
            windowStart,
            windowEnd,
            variant: input.variant,
        });
        return applyComputedAutoFill(tx, currentContext, computed, input.fingerprint, {
            scope: "month",
            month,
        });
    });
}
