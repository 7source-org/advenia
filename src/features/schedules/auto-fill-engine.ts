import { createHash } from "node:crypto";
import {
    type HoldingUnavailability,
    type IntervalService,
    appliesTo,
    isoDateOf,
    servicesOverlap,
} from "@/features/unavailability/intervals";
import type { AutoFillSkipReason, AutoFillUnfilledReason } from "./schemas";

// Pure, framework-free allocation engine for automatic Draft Schedule filling.
// No database, Next.js, or React imports: takes a normalized snapshot and produces deterministic proposals,
// unfilled vacancies with primary reasons, and skipped targets/positions with exact reasons.

export type AutoFillEngineService = IntervalService & {
    name: string;
    hasStarted: boolean;
};

export type AutoFillEnginePosition = {
    positionId: string;
    positionName: string | null;
    implicit: boolean;
    needsReview: boolean;
    effectiveTarget: number;
    existingActiveCount: number;
};

export type AutoFillEngineTarget = {
    serviceId: string;
    ministryId: string;
    ministryName: string;
    ministryNameKey: string;
    scheduleStatus: "absent" | "draft" | "published";
    positions: readonly AutoFillEnginePosition[];
};

export type AutoFillEngineCandidate = {
    ministryId: string;
    linkId: string;
    personId: string;
    personName: string;
    active: boolean;
    guest: boolean;
    awaitingConsent: boolean;
    allPositions: boolean;
    activePositionIds: readonly string[];
};

export type AutoFillEngineExistingAssignment = {
    linkId: string;
    serviceId: string;
    ministryId: string;
    status: "draft" | "pending" | "confirmed" | "declined";
    service: IntervalService;
};

export type AutoFillEngineUnavailability = {
    linkId: string;
    unavailability: HoldingUnavailability;
};

export type AutoFillEngineInput = {
    variant: number;
    windowStart: string;
    windowEnd: string;
    services: readonly AutoFillEngineService[];
    targets: readonly AutoFillEngineTarget[];
    candidates: readonly AutoFillEngineCandidate[];
    unavailabilities: readonly AutoFillEngineUnavailability[];
    existingAssignments: readonly AutoFillEngineExistingAssignment[];
};

export type AutoFillProposedAssignment = {
    serviceId: string;
    ministryId: string;
    ministryName: string;
    positionId: string;
    positionName: string | null;
    linkId: string;
    personId: string;
    personName: string;
    awaitingConsent: boolean;
    sameDayWarning: boolean;
    positionOrder: number;
};

export type AutoFillEngineUnfilled = {
    serviceId: string;
    ministryId: string;
    ministryName: string;
    positionId: string;
    positionName: string | null;
    count: number;
    reason: AutoFillUnfilledReason;
    positionOrder: number;
};

export type AutoFillEngineSkipped = {
    serviceId: string;
    ministryId: string;
    ministryName: string;
    positionId: string | null;
    positionName: string | null;
    reason: AutoFillSkipReason;
    positionOrder: number;
};

export type AutoFillEngineResult = {
    proposed: AutoFillProposedAssignment[];
    unfilled: AutoFillEngineUnfilled[];
    skipped: AutoFillEngineSkipped[];
};

type Slot = {
    service: AutoFillEngineService;
    ministryId: string;
    ministryName: string;
    ministryNameKey: string;
    positionId: string;
    positionName: string | null;
    implicit: boolean;
    positionOrder: number;
    slotIndex: number;
    qualified: readonly AutoFillEngineCandidate[];
};

type ActiveRecord = {
    serviceId: string;
    ministryId: string;
    service: IntervalService;
    localTimestampMs: number;
    inLoadWindow: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const LOOKBACK_DAYS = 90;

const subtractDays = (localDate: string, days: number): string => isoDateOf(new Date(Date.parse(`${localDate}T00:00:00Z`) - days * DAY_MS));

const localTimestampMsOf = (service: Pick<IntervalService, "localDate" | "startTime">): number =>
    Date.parse(`${service.localDate}T${service.startTime}:00Z`);

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function compareServices(a: AutoFillEngineService, b: AutoFillEngineService): number {
    return compareStrings(a.localDate, b.localDate) || compareStrings(a.startTime, b.startTime) || compareStrings(a.id, b.id);
}

function compareSlots(a: Slot, b: Slot): number {
    return (
        compareServices(a.service, b.service) ||
        compareStrings(a.ministryNameKey, b.ministryNameKey) ||
        compareStrings(a.ministryId, b.ministryId) ||
        a.positionOrder - b.positionOrder ||
        compareStrings(a.positionId, b.positionId) ||
        a.slotIndex - b.slotIndex
    );
}

function tieBreakKey(variant: number, slot: Slot, personId: string): string {
    if (variant === 0) return personId;
    return createHash("sha256").update(`${variant}:${slot.service.id}:${slot.ministryId}:${slot.positionId}:${personId}`).digest("hex");
}

function skipReasonOf(service: AutoFillEngineService, scheduleStatus: AutoFillEngineTarget["scheduleStatus"]): AutoFillSkipReason | null {
    if (service.status === "cancelled") return "serviceCancelled";
    if (service.hasStarted) return "serviceStarted";
    if (scheduleStatus === "published") return "alreadyPublished";
    if (service.timeStatus !== "resolved") return "serviceTimePending";
    return null;
}

export function runAutoFillEngine(input: AutoFillEngineInput): AutoFillEngineResult {
    const serviceById = new Map(input.services.map((service) => [service.id, service]));
    const lookbackStart = subtractDays(input.windowStart, LOOKBACK_DAYS);
    const inLoadWindow = (localDate: string) => localDate >= lookbackStart && localDate <= input.windowEnd;

    // Candidate pools by Ministry (strictly active, non-guest Links in the Ministry).
    const poolByMinistry = new Map<string, AutoFillEngineCandidate[]>();
    for (const candidate of input.candidates) {
        if (!candidate.active || candidate.guest) continue;
        const list = poolByMinistry.get(candidate.ministryId);
        if (list) list.push(candidate);
        else poolByMinistry.set(candidate.ministryId, [candidate]);
    }

    // Index Unavailabilities by linkId.
    const unavailabilitiesByLink = new Map<string, HoldingUnavailability[]>();
    for (const { linkId, unavailability } of input.unavailabilities) {
        const list = unavailabilitiesByLink.get(linkId);
        if (list) list.push(unavailability);
        else unavailabilitiesByLink.set(linkId, [unavailability]);
    }

    // Index active (non-declined, non-cancelled) Assignments by linkId.
    const activeByLink = new Map<string, ActiveRecord[]>();
    const pushActive = (linkId: string, record: ActiveRecord) => {
        const list = activeByLink.get(linkId);
        if (list) list.push(record);
        else activeByLink.set(linkId, [record]);
    };

    for (const existing of input.existingAssignments) {
        if (existing.status === "declined" || existing.service.status === "cancelled") continue;
        pushActive(existing.linkId, {
            serviceId: existing.serviceId,
            ministryId: existing.ministryId,
            service: existing.service,
            localTimestampMs: localTimestampMsOf(existing.service),
            inLoadWindow: inLoadWindow(existing.service.localDate),
        });
    }

    // Expand targets into skipped items and open vacancy slots.
    const skipped: AutoFillEngineSkipped[] = [];
    const remainingSlots: Slot[] = [];
    const ministryOrderById = new Map<string, string>();

    for (const target of input.targets) {
        ministryOrderById.set(target.ministryId, target.ministryNameKey);
        const service = serviceById.get(target.serviceId);
        if (!service) continue;

        const targetSkip = skipReasonOf(service, target.scheduleStatus);
        if (targetSkip) {
            skipped.push({
                serviceId: service.id,
                ministryId: target.ministryId,
                ministryName: target.ministryName,
                positionId: null,
                positionName: null,
                reason: targetSkip,
                positionOrder: -1,
            });
            continue;
        }

        const pool = poolByMinistry.get(target.ministryId) ?? [];
        for (let positionOrder = 0; positionOrder < target.positions.length; positionOrder++) {
            const position = target.positions[positionOrder]!;
            if (position.needsReview) {
                skipped.push({
                    serviceId: service.id,
                    ministryId: target.ministryId,
                    ministryName: target.ministryName,
                    positionId: position.positionId,
                    positionName: position.positionName,
                    reason: "positionNeedsReview",
                    positionOrder,
                });
                continue;
            }
            const vacancies = Math.max(0, position.effectiveTarget - position.existingActiveCount);
            if (vacancies === 0) continue;

            const qualified = position.implicit
                ? pool
                : pool.filter((candidate) => candidate.allPositions || candidate.activePositionIds.includes(position.positionId));

            for (let slotIndex = 0; slotIndex < vacancies; slotIndex++) {
                remainingSlots.push({
                    service,
                    ministryId: target.ministryId,
                    ministryName: target.ministryName,
                    ministryNameKey: target.ministryNameKey,
                    positionId: position.positionId,
                    positionName: position.positionName,
                    implicit: position.implicit,
                    positionOrder,
                    slotIndex,
                    qualified,
                });
            }
        }
    }

    // Precompute unavailability exclusion per (serviceId, linkId).
    const unavailableCache = new Map<string, Set<string>>();
    const isUnavailableAt = (linkId: string, service: AutoFillEngineService): boolean => {
        let blocked = unavailableCache.get(service.id);
        if (!blocked) {
            blocked = new Set<string>();
            for (const [id, list] of unavailabilitiesByLink) {
                if (list.some((item) => appliesTo(item, service))) blocked.add(id);
            }
            unavailableCache.set(service.id, blocked);
        }
        return blocked.has(linkId);
    };

    const isAssignedInSameOrOverlappingService = (linkId: string, service: AutoFillEngineService): boolean => {
        const records = activeByLink.get(linkId);
        if (!records) return false;
        return records.some((record) => record.serviceId === service.id || servicesOverlap(record.service, service));
    };

    const eligibleForSlot = (slot: Slot): AutoFillEngineCandidate[] =>
        slot.qualified.filter(
            (candidate) =>
                !isUnavailableAt(candidate.linkId, slot.service) && !isAssignedInSameOrOverlappingService(candidate.linkId, slot.service),
        );

    const classifyUnfilledReason = (slot: Slot): AutoFillUnfilledReason => {
        if (slot.qualified.length === 0) return "noQualifiedPeople";
        const allUnavailable = slot.qualified.every((candidate) => isUnavailableAt(candidate.linkId, slot.service));
        const allAssignedElsewhere = slot.qualified.every((candidate) =>
            isAssignedInSameOrOverlappingService(candidate.linkId, slot.service),
        );
        if (allUnavailable && !allAssignedElsewhere) return "allUnavailable";
        if (allAssignedElsewhere && !allUnavailable) return "allAssignedElsewhere";
        if (allUnavailable) return "allUnavailable";
        return "noAvailableCandidates";
    };

    const candidateMetrics = (candidate: AutoFillEngineCandidate, slot: Slot) => {
        const records = activeByLink.get(candidate.linkId) ?? [];
        const slotTimestampMs = localTimestampMsOf(slot.service);
        let sameDay = false;
        let ministryLoad = 0;
        let churchLoad = 0;
        let minDistanceMs = Number.POSITIVE_INFINITY;

        for (const record of records) {
            if (record.service.localDate === slot.service.localDate) sameDay = true;
            if (!record.inLoadWindow) continue;
            churchLoad++;
            if (record.ministryId === slot.ministryId) {
                ministryLoad++;
                const distance = Math.abs(slotTimestampMs - record.localTimestampMs);
                if (distance < minDistanceMs) minDistanceMs = distance;
            }
        }

        return {
            sameDay,
            ministryLoad,
            minDistanceMs,
            churchLoad,
            tieBreak: tieBreakKey(input.variant, slot, candidate.personId),
        };
    };

    const proposed: AutoFillProposedAssignment[] = [];
    const unfilledByKey = new Map<string, AutoFillEngineUnfilled>();

    // Scarcity-first allocation loop: recompute eligibility dynamically after every pick.
    while (remainingSlots.length > 0) {
        let bestIndex = 0;
        let bestSlot = remainingSlots[0]!;
        let bestEligible = eligibleForSlot(bestSlot);

        for (let i = 1; i < remainingSlots.length; i++) {
            const slot = remainingSlots[i]!;
            const eligible = eligibleForSlot(slot);
            if (eligible.length < bestEligible.length || (eligible.length === bestEligible.length && compareSlots(slot, bestSlot) < 0)) {
                bestIndex = i;
                bestSlot = slot;
                bestEligible = eligible;
            }
        }

        remainingSlots.splice(bestIndex, 1);

        if (bestEligible.length === 0) {
            const reason = classifyUnfilledReason(bestSlot);
            const key = `${bestSlot.service.id}:${bestSlot.ministryId}:${bestSlot.positionId}:${reason}`;
            const existing = unfilledByKey.get(key);
            if (existing) {
                existing.count++;
            } else {
                unfilledByKey.set(key, {
                    serviceId: bestSlot.service.id,
                    ministryId: bestSlot.ministryId,
                    ministryName: bestSlot.ministryName,
                    positionId: bestSlot.positionId,
                    positionName: bestSlot.positionName,
                    count: 1,
                    reason,
                    positionOrder: bestSlot.positionOrder,
                });
            }
            continue;
        }

        const ranked = bestEligible
            .map((candidate) => ({ candidate, metrics: candidateMetrics(candidate, bestSlot) }))
            .toSorted((a, b) => {
                // 1. Soft same-day avoidance
                if (a.metrics.sameDay !== b.metrics.sameDay) return a.metrics.sameDay ? 1 : -1;
                // 2. Fewest active Assignments in this Ministry in 90-day + target window
                if (a.metrics.ministryLoad !== b.metrics.ministryLoad) return a.metrics.ministryLoad - b.metrics.ministryLoad;
                // 3. Longest distance / time since most recent active Assignment in this Ministry (never-served = Infinity first)
                if (a.metrics.minDistanceMs !== b.metrics.minDistanceMs) {
                    if (a.metrics.minDistanceMs === Number.POSITIVE_INFINITY) return -1;
                    if (b.metrics.minDistanceMs === Number.POSITIVE_INFINITY) return 1;
                    return b.metrics.minDistanceMs - a.metrics.minDistanceMs;
                }
                // 4. Fewest active Assignments across the whole Church in the same window
                if (a.metrics.churchLoad !== b.metrics.churchLoad) return a.metrics.churchLoad - b.metrics.churchLoad;
                // 5. Canonical or deterministic variant hash tie-breaker
                return compareStrings(a.metrics.tieBreak, b.metrics.tieBreak) || compareStrings(a.candidate.personId, b.candidate.personId);
            });

        const chosen = ranked[0]!;
        proposed.push({
            serviceId: bestSlot.service.id,
            ministryId: bestSlot.ministryId,
            ministryName: bestSlot.ministryName,
            positionId: bestSlot.positionId,
            positionName: bestSlot.positionName,
            linkId: chosen.candidate.linkId,
            personId: chosen.candidate.personId,
            personName: chosen.candidate.personName,
            awaitingConsent: chosen.candidate.awaitingConsent,
            sameDayWarning: chosen.metrics.sameDay,
            positionOrder: bestSlot.positionOrder,
        });

        pushActive(chosen.candidate.linkId, {
            serviceId: bestSlot.service.id,
            ministryId: bestSlot.ministryId,
            service: bestSlot.service,
            localTimestampMs: localTimestampMsOf(bestSlot.service),
            inLoadWindow: inLoadWindow(bestSlot.service.localDate),
        });
    }

    const compareEntryOrder = (
        a: { serviceId: string; ministryId: string; positionOrder: number; positionId: string | null },
        b: { serviceId: string; ministryId: string; positionOrder: number; positionId: string | null },
    ): number => {
        const serviceA = serviceById.get(a.serviceId)!;
        const serviceB = serviceById.get(b.serviceId)!;
        return (
            compareServices(serviceA, serviceB) ||
            compareStrings(ministryOrderById.get(a.ministryId) ?? "", ministryOrderById.get(b.ministryId) ?? "") ||
            compareStrings(a.ministryId, b.ministryId) ||
            a.positionOrder - b.positionOrder ||
            compareStrings(a.positionId ?? "", b.positionId ?? "")
        );
    };

    proposed.sort(
        (a, b) => compareEntryOrder(a, b) || compareStrings(a.personName, b.personName) || compareStrings(a.personId, b.personId),
    );
    const unfilled = [...unfilledByKey.values()].toSorted(compareEntryOrder);
    skipped.sort(compareEntryOrder);

    return { proposed, unfilled, skipped };
}
