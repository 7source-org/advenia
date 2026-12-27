import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
    type AutoFillEngineCandidate,
    type AutoFillEngineExistingAssignment,
    type AutoFillEngineInput,
    type AutoFillEngineService,
    type AutoFillEngineTarget,
    type AutoFillEngineUnavailability,
    runAutoFillEngine,
} from "./auto-fill-engine";
import { appliesTo, servicesOverlap } from "@/features/unavailability/intervals";

const DATES = ["2026-05-02", "2026-05-03", "2026-05-09", "2026-05-10"] as const;
const TIME_SLOTS = [
    { startTime: "09:00", endTime: "10:30", endsNextDay: false },
    { startTime: "10:00", endTime: "11:30", endsNextDay: false },
    { startTime: "18:00", endTime: "19:30", endsNextDay: false },
    { startTime: "23:00", endTime: "01:00", endsNextDay: true },
] as const;

const engineInputArb: fc.Arbitrary<AutoFillEngineInput> = fc
    .record({
        variant: fc.integer({ min: 0, max: 5 }),
        serviceSpecs: fc.array(
            fc.record({
                localDate: fc.constantFrom(...DATES),
                slot: fc.constantFrom(...TIME_SLOTS),
                timeStatus: fc.constantFrom<"resolved" | "pending">("resolved", "resolved", "resolved", "pending"),
                status: fc.constantFrom<"scheduled" | "cancelled">("scheduled", "scheduled", "scheduled", "cancelled"),
                hasStarted: fc.boolean(),
            }),
            { minLength: 1, maxLength: 6 },
        ),
        ministryCount: fc.integer({ min: 1, max: 3 }),
        candidateCount: fc.integer({ min: 0, max: 8 }),
        seedData: fc.record({
            scheduleStatuses: fc.array(fc.constantFrom<"absent" | "draft" | "published">("absent", "draft", "published"), {
                minLength: 18,
                maxLength: 18,
            }),
            positionFlags: fc.array(
                fc.record({
                    implicit: fc.boolean(),
                    needsReview: fc.boolean(),
                    effectiveTarget: fc.integer({ min: 0, max: 3 }),
                    existingActiveCount: fc.integer({ min: 0, max: 2 }),
                }),
                { minLength: 36, maxLength: 36 },
            ),
            candidateFlags: fc.array(
                fc.record({
                    active: fc.boolean(),
                    guest: fc.boolean(),
                    awaitingConsent: fc.boolean(),
                    allPositions: fc.boolean(),
                    pos0: fc.boolean(),
                    pos1: fc.boolean(),
                    unavailableDateIndex: fc.option(fc.integer({ min: 0, max: DATES.length - 1 }), { nil: null }),
                }),
                { minLength: 24, maxLength: 24 },
            ),
            existingStatus: fc.array(
                fc.constantFrom<"draft" | "pending" | "confirmed" | "declined">("draft", "pending", "confirmed", "declined"),
                {
                    minLength: 8,
                    maxLength: 8,
                },
            ),
        }),
    })
    .map(({ variant, serviceSpecs, ministryCount, candidateCount, seedData }) => {
        const services: AutoFillEngineService[] = serviceSpecs.map((spec, index) => ({
            id: `svc-${index}`,
            name: `Service ${index}`,
            localDate: spec.localDate,
            startTime: spec.slot.startTime,
            endTime: spec.slot.endTime,
            endsNextDay: spec.slot.endsNextDay,
            timeStatus: spec.timeStatus,
            status: spec.status,
            hasStarted: spec.hasStarted,
        }));

        const targets: AutoFillEngineTarget[] = [];
        let tIdx = 0;
        let pIdx = 0;
        for (const service of services) {
            for (let m = 0; m < ministryCount; m++) {
                const ministryId = `min-${m}`;
                const f0 = seedData.positionFlags[pIdx++ % seedData.positionFlags.length]!;
                const f1 = seedData.positionFlags[pIdx++ % seedData.positionFlags.length]!;
                targets.push({
                    serviceId: service.id,
                    ministryId,
                    ministryName: `Ministry ${m}`,
                    ministryNameKey: `ministry ${m}`,
                    scheduleStatus: seedData.scheduleStatuses[tIdx++ % seedData.scheduleStatuses.length]!,
                    positions: [
                        {
                            positionId: `${ministryId}-pos-0`,
                            positionName: f0.implicit ? null : "Pos 0",
                            implicit: f0.implicit,
                            needsReview: f0.needsReview,
                            effectiveTarget: f0.effectiveTarget,
                            existingActiveCount: f0.existingActiveCount,
                        },
                        {
                            positionId: `${ministryId}-pos-1`,
                            positionName: "Pos 1",
                            implicit: false,
                            needsReview: f1.needsReview,
                            effectiveTarget: f1.effectiveTarget,
                            existingActiveCount: f1.existingActiveCount,
                        },
                    ],
                });
            }
        }

        const candidates: AutoFillEngineCandidate[] = [];
        const unavailabilities: AutoFillEngineUnavailability[] = [];
        let cIdx = 0;
        for (let m = 0; m < ministryCount; m++) {
            const ministryId = `min-${m}`;
            for (let c = 0; c < candidateCount; c++) {
                const flags = seedData.candidateFlags[cIdx++ % seedData.candidateFlags.length]!;
                const linkId = `link-${c}`;
                const activePositionIds: string[] = [];
                if (flags.pos0) activePositionIds.push(`${ministryId}-pos-0`);
                if (flags.pos1) activePositionIds.push(`${ministryId}-pos-1`);
                candidates.push({
                    ministryId,
                    linkId,
                    personId: `person-${c}`,
                    personName: `Person ${c}`,
                    active: flags.active,
                    guest: flags.guest,
                    awaitingConsent: flags.awaitingConsent,
                    allPositions: flags.allPositions,
                    activePositionIds,
                });
                if (m === 0 && flags.unavailableDateIndex !== null) {
                    const date = DATES[flags.unavailableDateIndex]!;
                    unavailabilities.push({
                        linkId,
                        unavailability: {
                            id: `unav-${c}`,
                            kind: "dates",
                            startDate: date,
                            endDate: date,
                            weekday: null,
                            startTime: null,
                            endTime: null,
                        },
                    });
                }
            }
        }

        const existingAssignments: AutoFillEngineExistingAssignment[] = [];
        if (services.length > 0 && candidateCount > 0) {
            const count = Math.min(services.length, candidateCount);
            for (let i = 0; i < count; i++) {
                existingAssignments.push({
                    linkId: `link-${i}`,
                    serviceId: services[i]!.id,
                    ministryId: `min-${i % ministryCount}`,
                    status: seedData.existingStatus[i % seedData.existingStatus.length]!,
                    service: services[i]!,
                });
            }
        }

        return {
            variant,
            windowStart: DATES[0],
            windowEnd: DATES[DATES.length - 1],
            services,
            targets,
            candidates,
            unavailabilities,
            existingAssignments,
        };
    });

describe("runAutoFillEngine properties", () => {
    it("is completely deterministic for any input and variant", () => {
        fc.assert(
            fc.property(engineInputArb, (input) => {
                expect(runAutoFillEngine(input)).toEqual(runAutoFillEngine(input));
            }),
            { numRuns: 50 },
        );
    });

    it("never violates eligibility, unavailability, or time-overlap hard constraints", () => {
        fc.assert(
            fc.property(engineInputArb, (input) => {
                const result = runAutoFillEngine(input);
                const serviceById = new Map(input.services.map((s) => [s.id, s]));
                const targetMap = new Map(input.targets.map((t) => [`${t.serviceId}:${t.ministryId}`, t]));

                for (const proposal of result.proposed) {
                    const service = serviceById.get(proposal.serviceId)!;
                    const target = targetMap.get(`${proposal.serviceId}:${proposal.ministryId}`)!;
                    const position = target.positions.find((p) => p.positionId === proposal.positionId)!;

                    // Target and position must not be skipped
                    expect(service.status).toBe("scheduled");
                    expect(service.hasStarted).toBe(false);
                    expect(service.timeStatus).toBe("resolved");
                    expect(target.scheduleStatus).not.toBe("published");
                    expect(position.needsReview).toBe(false);

                    // Candidate must be active, non-guest, and qualified for this position
                    const candidate = input.candidates.find((c) => c.ministryId === proposal.ministryId && c.linkId === proposal.linkId);
                    expect(candidate).toBeDefined();
                    expect(candidate!.active).toBe(true);
                    expect(candidate!.guest).toBe(false);
                    expect(position.implicit || candidate!.allPositions || candidate!.activePositionIds.includes(proposal.positionId)).toBe(
                        true,
                    );

                    // Candidate must not be unavailable for this service
                    const blocked = input.unavailabilities
                        .filter((u) => u.linkId === proposal.linkId)
                        .some((u) => appliesTo(u.unavailability, service));
                    expect(blocked).toBe(false);

                    // Candidate must not conflict with any active existing assignment
                    const existingConflict = input.existingAssignments.some(
                        (a) =>
                            a.linkId === proposal.linkId &&
                            a.status !== "declined" &&
                            a.service.status !== "cancelled" &&
                            (a.serviceId === proposal.serviceId || servicesOverlap(a.service, service)),
                    );
                    expect(existingConflict).toBe(false);
                }

                // No candidate proposed twice in the same or overlapping services
                for (let i = 0; i < result.proposed.length; i++) {
                    for (let j = i + 1; j < result.proposed.length; j++) {
                        const a = result.proposed[i]!;
                        const b = result.proposed[j]!;
                        if (a.linkId !== b.linkId) continue;
                        expect(a.serviceId).not.toBe(b.serviceId);
                        expect(servicesOverlap(serviceById.get(a.serviceId)!, serviceById.get(b.serviceId)!)).toBe(false);
                    }
                }
            }),
            { numRuns: 60 },
        );
    });

    it("conserves open vacancies exactly across proposed and unfilled entries", () => {
        fc.assert(
            fc.property(engineInputArb, (input) => {
                const result = runAutoFillEngine(input);
                const serviceById = new Map(input.services.map((s) => [s.id, s]));

                for (const target of input.targets) {
                    const service = serviceById.get(target.serviceId)!;
                    const targetSkipped =
                        service.status === "cancelled" ||
                        service.hasStarted ||
                        target.scheduleStatus === "published" ||
                        service.timeStatus !== "resolved";

                    for (const position of target.positions) {
                        const proposedCount = result.proposed.filter(
                            (p) =>
                                p.serviceId === target.serviceId &&
                                p.ministryId === target.ministryId &&
                                p.positionId === position.positionId,
                        ).length;
                        const unfilledCount = result.unfilled
                            .filter(
                                (u) =>
                                    u.serviceId === target.serviceId &&
                                    u.ministryId === target.ministryId &&
                                    u.positionId === position.positionId,
                            )
                            .reduce((sum, u) => sum + u.count, 0);

                        const expectedOpen =
                            targetSkipped || position.needsReview
                                ? 0
                                : Math.max(0, position.effectiveTarget - position.existingActiveCount);
                        expect(proposedCount + unfilledCount).toBe(expectedOpen);
                    }
                }
            }),
            { numRuns: 60 },
        );
    });
});
