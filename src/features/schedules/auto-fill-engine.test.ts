import { describe, expect, it } from "vitest";
import { type AutoFillEngineInput, runAutoFillEngine } from "./auto-fill-engine";

function makeService(overrides: Partial<AutoFillEngineInput["services"][number]> = {}): AutoFillEngineInput["services"][number] {
    return {
        id: "svc-1",
        name: "Divine Service",
        localDate: "2028-12-09",
        startTime: "10:30",
        endTime: "12:00",
        endsNextDay: false,
        status: "scheduled",
        timeStatus: "resolved",
        hasStarted: false,
        ...overrides,
    };
}

function makeCandidate(
    overrides: Partial<AutoFillEngineInput["candidates"][number]> & { linkId: string; personId: string; personName: string },
): AutoFillEngineInput["candidates"][number] {
    return {
        ministryId: "min-music",
        active: true,
        guest: false,
        awaitingConsent: false,
        allPositions: true,
        activePositionIds: [],
        ...overrides,
    };
}

describe("runAutoFillEngine", () => {
    it("fills only remaining open vacancies, preserves manual Assignments, and never assigns one Person to two Positions in the same Service", () => {
        const service = makeService();
        const result = runAutoFillEngine({
            variant: 0,
            windowStart: "2028-12-09",
            windowEnd: "2028-12-09",
            services: [service],
            targets: [
                {
                    serviceId: service.id,
                    ministryId: "min-music",
                    ministryName: "Music",
                    ministryNameKey: "music",
                    scheduleStatus: "draft",
                    positions: [
                        {
                            positionId: "pos-keyboard",
                            positionName: "Keyboard",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                        {
                            positionId: "pos-vocals",
                            positionName: "Vocals",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 2,
                            existingActiveCount: 1,
                        },
                    ],
                },
            ],
            candidates: [
                makeCandidate({ linkId: "link-alice", personId: "person-1", personName: "Alice" }),
                makeCandidate({ linkId: "link-bob", personId: "person-2", personName: "Bob" }),
                makeCandidate({ linkId: "link-carol", personId: "person-3", personName: "Carol" }),
            ],
            unavailabilities: [],
            existingAssignments: [
                // Alice is already manually assigned to Vocals in this Draft
                {
                    linkId: "link-alice",
                    serviceId: service.id,
                    ministryId: "min-music",
                    status: "draft",
                    service,
                },
            ],
        });

        // 1 vacancy on Keyboard + 1 remaining vacancy on Vocals (not 2); Alice cannot be picked for either
        expect(result.proposed).toHaveLength(2);
        expect(result.unfilled).toEqual([]);
        expect(result.skipped).toEqual([]);
        expect(result.proposed.map((p) => p.personId)).not.toContain("person-1");
        expect(new Set(result.proposed.map((p) => p.personId)).size).toBe(2);
        expect(result.proposed).toEqual([
            expect.objectContaining({ serviceId: service.id, ministryId: "min-music", positionId: "pos-keyboard", personId: "person-2" }),
            expect.objectContaining({ serviceId: service.id, ministryId: "min-music", positionId: "pos-vocals", personId: "person-3" }),
        ]);
    });

    it("excludes guests, inactive links, and archived-position restricted people, while allowing awaitingConsent and implicit Positions", () => {
        const service = makeService();
        const explicitResult = runAutoFillEngine({
            variant: 0,
            windowStart: "2028-12-09",
            windowEnd: "2028-12-09",
            services: [service],
            targets: [
                {
                    serviceId: service.id,
                    ministryId: "min-music",
                    ministryName: "Music",
                    ministryNameKey: "music",
                    scheduleStatus: "absent",
                    positions: [
                        {
                            positionId: "pos-guitar",
                            positionName: "Guitar",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 3,
                            existingActiveCount: 0,
                        },
                    ],
                },
            ],
            candidates: [
                makeCandidate({ linkId: "l-guest", personId: "p-guest", personName: "Guest", guest: true }),
                makeCandidate({ linkId: "l-inactive", personId: "p-inactive", personName: "Inactive", active: false }),
                // Specific mode whose only Position was archived -> activePositionIds is empty -> excluded
                makeCandidate({
                    linkId: "l-archived",
                    personId: "p-archived",
                    personName: "ArchivedOnly",
                    allPositions: false,
                    activePositionIds: [],
                }),
                // Specific mode restricted to another Position -> excluded
                makeCandidate({
                    linkId: "l-other",
                    personId: "p-other",
                    personName: "OtherPos",
                    allPositions: false,
                    activePositionIds: ["pos-keyboard"],
                }),
                // Active member awaiting consent with explicit Guitar qualification -> eligible & flagged
                makeCandidate({
                    linkId: "l-awaiting",
                    personId: "p-awaiting",
                    personName: "Awaiting",
                    awaitingConsent: true,
                    allPositions: false,
                    activePositionIds: ["pos-guitar"],
                }),
            ],
            unavailabilities: [],
            existingAssignments: [],
        });

        expect(explicitResult.proposed).toEqual([
            expect.objectContaining({
                positionId: "pos-guitar",
                personId: "p-awaiting",
                awaitingConsent: true,
                sameDayWarning: false,
            }),
        ]);
        expect(explicitResult.unfilled).toEqual([
            expect.objectContaining({
                serviceId: service.id,
                ministryId: "min-music",
                positionId: "pos-guitar",
                count: 2,
                reason: "allAssignedElsewhere",
            }),
        ]);

        // Implicit Position: every active non-guest Ministry member qualifies regardless of stored Position selections
        const implicitResult = runAutoFillEngine({
            variant: 0,
            windowStart: "2028-12-09",
            windowEnd: "2028-12-09",
            services: [service],
            targets: [
                {
                    serviceId: service.id,
                    ministryId: "min-music",
                    ministryName: "Music",
                    ministryNameKey: "music",
                    scheduleStatus: "absent",
                    positions: [
                        {
                            positionId: "implicit:min-music",
                            positionName: null,
                            implicit: true,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                    ],
                },
            ],
            candidates: [
                makeCandidate({
                    linkId: "l-restricted",
                    personId: "p-restricted",
                    personName: "Restricted",
                    allPositions: false,
                    activePositionIds: [],
                }),
            ],
            unavailabilities: [],
            existingAssignments: [],
        });

        expect(implicitResult.proposed).toEqual([expect.objectContaining({ positionId: "implicit:min-music", personId: "p-restricted" })]);
    });

    it("enforces Unavailability and overlapping-Service hard constraints and classifies unfilled reasons accurately", () => {
        const divine = makeService({ id: "svc-divine", localDate: "2028-12-09", startTime: "10:00", endTime: "12:00" });
        const overlapping = makeService({ id: "svc-overlap", localDate: "2028-12-09", startTime: "11:00", endTime: "12:30" });
        const result = runAutoFillEngine({
            variant: 0,
            windowStart: "2028-12-09",
            windowEnd: "2028-12-09",
            services: [divine],
            targets: [
                {
                    serviceId: divine.id,
                    ministryId: "min-music",
                    ministryName: "Music",
                    ministryNameKey: "music",
                    scheduleStatus: "absent",
                    positions: [
                        // 0 qualified
                        {
                            positionId: "pos-cello",
                            positionName: "Cello",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                        // Only Alice is qualified, and Alice is unavailable
                        {
                            positionId: "pos-drums",
                            positionName: "Drums",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                        // Only Bob is qualified, and Bob is assigned in an overlapping Service
                        {
                            positionId: "pos-bass",
                            positionName: "Bass",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                        // Both Alice (unavailable) and Bob (assigned elsewhere) qualify -> mixed reason
                        {
                            positionId: "pos-vocals",
                            positionName: "Vocals",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                    ],
                },
            ],
            candidates: [
                makeCandidate({
                    linkId: "l-alice",
                    personId: "p-alice",
                    personName: "Alice",
                    allPositions: false,
                    activePositionIds: ["pos-drums", "pos-vocals"],
                }),
                makeCandidate({
                    linkId: "l-bob",
                    personId: "p-bob",
                    personName: "Bob",
                    allPositions: false,
                    activePositionIds: ["pos-bass", "pos-vocals"],
                }),
            ],
            unavailabilities: [
                {
                    linkId: "l-alice",
                    unavailability: {
                        id: "u-1",
                        kind: "dates",
                        startDate: "2028-12-09",
                        endDate: "2028-12-09",
                        weekday: null,
                        startTime: "09:00",
                        endTime: "11:00",
                    },
                },
            ],
            existingAssignments: [
                {
                    linkId: "l-bob",
                    serviceId: overlapping.id,
                    ministryId: "min-sound",
                    status: "confirmed",
                    service: overlapping,
                },
            ],
        });

        expect(result.proposed).toEqual([]);
        expect(result.unfilled).toEqual([
            expect.objectContaining({ positionId: "pos-cello", count: 1, reason: "noQualifiedPeople" }),
            expect.objectContaining({ positionId: "pos-drums", count: 1, reason: "allUnavailable" }),
            expect.objectContaining({ positionId: "pos-bass", count: 1, reason: "allAssignedElsewhere" }),
            expect.objectContaining({ positionId: "pos-vocals", count: 1, reason: "noAvailableCandidates" }),
        ]);
    });

    it("skips published Schedules, started/cancelled/timePending Services, and needsReview Positions while filling sibling Positions", () => {
        const publishedSvc = makeService({ id: "svc-pub", localDate: "2028-12-02" });
        const startedSvc = makeService({ id: "svc-started", localDate: "2028-12-03", hasStarted: true });
        const cancelledSvc = makeService({ id: "svc-cancelled", localDate: "2028-12-04", status: "cancelled" });
        const pendingSvc = makeService({ id: "svc-pending", localDate: "2028-12-05", timeStatus: "pending" });
        const partialSvc = makeService({ id: "svc-partial", localDate: "2028-12-09" });

        const result = runAutoFillEngine({
            variant: 0,
            windowStart: "2028-12-01",
            windowEnd: "2028-12-31",
            services: [publishedSvc, startedSvc, cancelledSvc, pendingSvc, partialSvc],
            targets: [
                {
                    serviceId: publishedSvc.id,
                    ministryId: "min-music",
                    ministryName: "Music",
                    ministryNameKey: "music",
                    scheduleStatus: "published",
                    positions: [
                        {
                            positionId: "p1",
                            positionName: "Keys",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                    ],
                },
                {
                    serviceId: startedSvc.id,
                    ministryId: "min-music",
                    ministryName: "Music",
                    ministryNameKey: "music",
                    scheduleStatus: "draft",
                    positions: [
                        {
                            positionId: "p1",
                            positionName: "Keys",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                    ],
                },
                {
                    serviceId: cancelledSvc.id,
                    ministryId: "min-music",
                    ministryName: "Music",
                    ministryNameKey: "music",
                    scheduleStatus: "absent",
                    positions: [
                        {
                            positionId: "p1",
                            positionName: "Keys",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                    ],
                },
                {
                    serviceId: pendingSvc.id,
                    ministryId: "min-music",
                    ministryName: "Music",
                    ministryNameKey: "music",
                    scheduleStatus: "absent",
                    positions: [
                        {
                            positionId: "p1",
                            positionName: "Keys",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                    ],
                },
                {
                    serviceId: partialSvc.id,
                    ministryId: "min-music",
                    ministryName: "Music",
                    ministryNameKey: "music",
                    scheduleStatus: "draft",
                    positions: [
                        {
                            positionId: "p-rev",
                            positionName: "Old",
                            implicit: false,
                            needsReview: true,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                        {
                            positionId: "p-ok",
                            positionName: "Vocals",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                    ],
                },
            ],
            candidates: [makeCandidate({ linkId: "l-1", personId: "p-1", personName: "Alice" })],
            unavailabilities: [],
            existingAssignments: [],
        });

        expect(result.proposed).toEqual([expect.objectContaining({ serviceId: partialSvc.id, positionId: "p-ok", personId: "p-1" })]);
        expect(result.skipped).toEqual([
            expect.objectContaining({ serviceId: publishedSvc.id, positionId: null, reason: "alreadyPublished" }),
            expect.objectContaining({ serviceId: startedSvc.id, positionId: null, reason: "serviceStarted" }),
            expect.objectContaining({ serviceId: cancelledSvc.id, positionId: null, reason: "serviceCancelled" }),
            expect.objectContaining({ serviceId: pendingSvc.id, positionId: null, reason: "serviceTimePending" }),
            expect.objectContaining({ serviceId: partialSvc.id, positionId: "p-rev", positionName: "Old", reason: "positionNeedsReview" }),
        ]);
    });

    it("allocates scarcity-first across Ministries to prevent starvation", () => {
        const sabbath = makeService({ id: "svc-sabbath" });
        // Welcome comes alphabetically BEFORE Sound (or even after), has 2 eligible (Alice & Bob),
        // while Sound has only 1 eligible (Alice). Scarcity-first must give Alice to Sound and Bob to Welcome!
        const result = runAutoFillEngine({
            variant: 0,
            windowStart: "2028-12-09",
            windowEnd: "2028-12-09",
            services: [sabbath],
            targets: [
                {
                    serviceId: sabbath.id,
                    ministryId: "min-a-welcome",
                    ministryName: "A-Welcome",
                    ministryNameKey: "a-welcome",
                    scheduleStatus: "absent",
                    positions: [
                        {
                            positionId: "pos-greeter",
                            positionName: "Greeter",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                    ],
                },
                {
                    serviceId: sabbath.id,
                    ministryId: "min-z-sound",
                    ministryName: "Z-Sound",
                    ministryNameKey: "z-sound",
                    scheduleStatus: "absent",
                    positions: [
                        {
                            positionId: "pos-tech",
                            positionName: "Technician",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                    ],
                },
            ],
            candidates: [
                makeCandidate({ ministryId: "min-a-welcome", linkId: "l-alice", personId: "p-1-alice", personName: "Alice" }),
                makeCandidate({ ministryId: "min-a-welcome", linkId: "l-bob", personId: "p-2-bob", personName: "Bob" }),
                makeCandidate({ ministryId: "min-z-sound", linkId: "l-alice", personId: "p-1-alice", personName: "Alice" }),
            ],
            unavailabilities: [],
            existingAssignments: [],
        });

        expect(result.unfilled).toEqual([]);
        expect(result.proposed).toEqual([
            expect.objectContaining({ ministryId: "min-a-welcome", positionId: "pos-greeter", personId: "p-2-bob" }),
            expect.objectContaining({ ministryId: "min-z-sound", positionId: "pos-tech", personId: "p-1-alice" }),
        ]);
    });

    it("avoids same-day non-overlapping Services when another candidate exists, and falls back with sameDayWarning when only same-day candidate is eligible", () => {
        const sabbathSchool = makeService({
            id: "svc-ss",
            name: "Sabbath School",
            localDate: "2028-12-09",
            startTime: "09:00",
            endTime: "10:30",
        });
        const divine = makeService({ id: "svc-ds", name: "Divine Service", localDate: "2028-12-09", startTime: "10:30", endTime: "12:00" });

        // Case 1: Alice is in Sabbath School, Bob is free -> pick Bob with sameDayWarning: false
        // Even though Bob has HIGHER Ministry load than Alice, same-day avoidance has higher priority!
        const avoidResult = runAutoFillEngine({
            variant: 0,
            windowStart: "2028-12-09",
            windowEnd: "2028-12-09",
            services: [divine],
            targets: [
                {
                    serviceId: divine.id,
                    ministryId: "min-music",
                    ministryName: "Music",
                    ministryNameKey: "music",
                    scheduleStatus: "absent",
                    positions: [
                        {
                            positionId: "pos-vocals",
                            positionName: "Vocals",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                    ],
                },
            ],
            candidates: [
                makeCandidate({ linkId: "l-alice", personId: "p-1-alice", personName: "Alice" }),
                makeCandidate({ linkId: "l-bob", personId: "p-2-bob", personName: "Bob" }),
            ],
            unavailabilities: [],
            existingAssignments: [
                { linkId: "l-alice", serviceId: sabbathSchool.id, ministryId: "min-welcome", status: "confirmed", service: sabbathSchool },
                {
                    linkId: "l-bob",
                    serviceId: "svc-prev",
                    ministryId: "min-music",
                    status: "confirmed",
                    service: makeService({ id: "svc-prev", localDate: "2028-12-02" }),
                },
            ],
        });
        expect(avoidResult.proposed).toEqual([expect.objectContaining({ personId: "p-2-bob", sameDayWarning: false })]);

        // Case 2: Only Alice is eligible -> back-to-back is NOT an overlap conflict -> pick Alice with sameDayWarning: true
        const fallbackResult = runAutoFillEngine({
            variant: 0,
            windowStart: "2028-12-09",
            windowEnd: "2028-12-09",
            services: [divine],
            targets: [
                {
                    serviceId: divine.id,
                    ministryId: "min-music",
                    ministryName: "Music",
                    ministryNameKey: "music",
                    scheduleStatus: "absent",
                    positions: [
                        {
                            positionId: "pos-vocals",
                            positionName: "Vocals",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                    ],
                },
            ],
            candidates: [makeCandidate({ linkId: "l-alice", personId: "p-1-alice", personName: "Alice" })],
            unavailabilities: [],
            existingAssignments: [
                { linkId: "l-alice", serviceId: sabbathSchool.id, ministryId: "min-welcome", status: "confirmed", service: sabbathSchool },
            ],
        });
        expect(fallbackResult.unfilled).toEqual([]);
        expect(fallbackResult.proposed).toEqual([expect.objectContaining({ personId: "p-1-alice", sameDayWarning: true })]);
    });

    it("ranks by 90-day Ministry load (ignoring declined & out-of-window), recency across 4 Sabbaths, Church-wide load, and variant tie-breaks", () => {
        const s1 = makeService({ id: "svc-1", localDate: "2028-12-02" });
        const s2 = makeService({ id: "svc-2", localDate: "2028-12-09" });
        const s3 = makeService({ id: "svc-3", localDate: "2028-12-16" });
        const s4 = makeService({ id: "svc-4", localDate: "2028-12-23" });
        const lastSabbath = makeService({ id: "svc-prev", localDate: "2028-11-25" });
        const oldService = makeService({ id: "svc-old", localDate: "2028-08-01" }); // > 90 days before 2028-12-01

        // 4 Sabbaths with 3 equal candidates; Alice served last Sabbath; Bob has a declined Assignment last Sabbath (ignored)
        // and an Assignment older than 90 days (ignored); Carol has 1 Assignment in another Ministry (secondary Church-wide load)
        const monthResult = runAutoFillEngine({
            variant: 0,
            windowStart: "2028-12-01",
            windowEnd: "2028-12-31",
            services: [s1, s2, s3, s4],
            targets: [s1, s2, s3, s4].map((svc) => ({
                serviceId: svc.id,
                ministryId: "min-music",
                ministryName: "Music",
                ministryNameKey: "music",
                scheduleStatus: "absent" as const,
                positions: [
                    {
                        positionId: "pos-1",
                        positionName: "Vocals",
                        implicit: false,
                        needsReview: false,
                        effectiveTarget: 1,
                        existingActiveCount: 0,
                    },
                ],
            })),
            candidates: [
                makeCandidate({ linkId: "l-alice", personId: "p-1-alice", personName: "Alice" }),
                makeCandidate({ linkId: "l-bob", personId: "p-2-bob", personName: "Bob" }),
                makeCandidate({ linkId: "l-carol", personId: "p-3-carol", personName: "Carol" }),
            ],
            unavailabilities: [],
            existingAssignments: [
                // Alice served last Sabbath in Music (counts toward load=1 and recency)
                { linkId: "l-alice", serviceId: lastSabbath.id, ministryId: "min-music", status: "confirmed", service: lastSabbath },
                // Bob declined last Sabbath (MUST NOT count!) and served > 90 days ago (MUST NOT count!)
                { linkId: "l-bob", serviceId: lastSabbath.id, ministryId: "min-music", status: "declined", service: lastSabbath },
                { linkId: "l-bob", serviceId: oldService.id, ministryId: "min-music", status: "confirmed", service: oldService },
                // Carol served in another Ministry (Ministry load=0, Church load=1 -> Bob beats Carol on S1!)
                { linkId: "l-carol", serviceId: lastSabbath.id, ministryId: "min-sound", status: "confirmed", service: lastSabbath },
            ],
        });

        // S1: Bob (minLoad 0, churchLoad 0) beats Carol (minLoad 0, churchLoad 1) beats Alice (minLoad 1)
        // S2: Carol (minLoad 0) beats Alice (minLoad 1) & Bob (minLoad 1)
        // S3: all minLoad 1; recency from Dec 16: Alice served Nov 25 (21d) > Bob Dec 2 (14d) > Carol Dec 9 (7d) -> Alice!
        // S4: Bob & Carol minLoad 1 vs Alice minLoad 2; recency from Dec 23: Bob Dec 2 (21d) > Carol Dec 9 (14d) -> Bob!
        expect(monthResult.proposed.map((p) => p.personId)).toEqual(["p-2-bob", "p-3-carol", "p-1-alice", "p-2-bob"]);

        // Variant tie-breaking: with 4 completely tied candidates, variant=0 is deterministic and higher variants produce
        // alternative picks without violating fairness or hard constraints.
        const singleInput: AutoFillEngineInput = {
            variant: 0,
            windowStart: "2028-12-09",
            windowEnd: "2028-12-09",
            services: [s2],
            targets: [
                {
                    serviceId: s2.id,
                    ministryId: "min-music",
                    ministryName: "Music",
                    ministryNameKey: "music",
                    scheduleStatus: "absent",
                    positions: [
                        {
                            positionId: "pos-1",
                            positionName: "Vocals",
                            implicit: false,
                            needsReview: false,
                            effectiveTarget: 1,
                            existingActiveCount: 0,
                        },
                    ],
                },
            ],
            candidates: [
                makeCandidate({ linkId: "l-1", personId: "p-1", personName: "One" }),
                makeCandidate({ linkId: "l-2", personId: "p-2", personName: "Two" }),
                makeCandidate({ linkId: "l-3", personId: "p-3", personName: "Three" }),
                makeCandidate({ linkId: "l-4", personId: "p-4", personName: "Four" }),
            ],
            unavailabilities: [],
            existingAssignments: [],
        };
        const v0a = runAutoFillEngine(singleInput);
        const v0b = runAutoFillEngine(singleInput);
        expect(v0a.proposed[0]?.personId).toBe("p-1");
        expect(v0b).toEqual(v0a);

        const picksAcrossVariants = new Set<string>();
        for (let variant = 0; variant < 10; variant++) {
            const r = runAutoFillEngine({ ...singleInput, variant });
            picksAcrossVariants.add(r.proposed[0]!.personId);
        }
        expect(picksAcrossVariants.size).toBeGreaterThan(1);

        // Variant > 0 must NEVER override primary fairness (lower Ministry load always wins)
        const fairnessInput: AutoFillEngineInput = {
            ...singleInput,
            candidates: [
                makeCandidate({ linkId: "l-1", personId: "p-1", personName: "One" }),
                makeCandidate({ linkId: "l-2", personId: "p-2", personName: "Two" }),
            ],
            existingAssignments: [
                { linkId: "l-1", serviceId: lastSabbath.id, ministryId: "min-music", status: "confirmed", service: lastSabbath },
            ],
        };
        for (let variant = 0; variant < 10; variant++) {
            expect(runAutoFillEngine({ ...fairnessInput, variant }).proposed[0]?.personId).toBe("p-2");
        }
    });

    it("detects overnight Service overlaps across midnight while allowing back-to-back overnight boundaries", () => {
        const watchNight = makeService({
            id: "svc-watch",
            localDate: "2028-12-31",
            startTime: "23:00",
            endTime: "01:00",
            endsNextDay: true,
        });
        const overlapAfterMidnight = makeService({
            id: "svc-newyear-overlap",
            localDate: "2029-01-01",
            startTime: "00:30",
            endTime: "02:00",
            endsNextDay: false,
        });
        const backToBackAfterMidnight = makeService({
            id: "svc-newyear-touch",
            localDate: "2029-01-01",
            startTime: "01:00",
            endTime: "02:00",
            endsNextDay: false,
        });

        const baseTarget = (service: AutoFillEngineInput["services"][number]) => ({
            serviceId: service.id,
            ministryId: "min-music",
            ministryName: "Music",
            ministryNameKey: "music",
            scheduleStatus: "absent" as const,
            positions: [
                {
                    positionId: "pos-1",
                    positionName: "Keys",
                    implicit: false,
                    needsReview: false,
                    effectiveTarget: 1,
                    existingActiveCount: 0,
                },
            ],
        });

        const blocked = runAutoFillEngine({
            variant: 0,
            windowStart: "2029-01-01",
            windowEnd: "2029-01-01",
            services: [overlapAfterMidnight],
            targets: [baseTarget(overlapAfterMidnight)],
            candidates: [makeCandidate({ linkId: "l-1", personId: "p-1", personName: "Alice" })],
            unavailabilities: [],
            existingAssignments: [
                { linkId: "l-1", serviceId: watchNight.id, ministryId: "min-sound", status: "draft", service: watchNight },
            ],
        });
        expect(blocked.proposed).toEqual([]);
        expect(blocked.unfilled).toEqual([expect.objectContaining({ reason: "allAssignedElsewhere" })]);

        const allowed = runAutoFillEngine({
            variant: 0,
            windowStart: "2029-01-01",
            windowEnd: "2029-01-01",
            services: [backToBackAfterMidnight],
            targets: [baseTarget(backToBackAfterMidnight)],
            candidates: [makeCandidate({ linkId: "l-1", personId: "p-1", personName: "Alice" })],
            unavailabilities: [],
            existingAssignments: [
                { linkId: "l-1", serviceId: watchNight.id, ministryId: "min-sound", status: "draft", service: watchNight },
            ],
        });
        expect(allowed.proposed).toEqual([expect.objectContaining({ personId: "p-1", sameDayWarning: false })]);
    });
});
