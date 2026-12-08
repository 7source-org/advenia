import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry } from "@/features/ministries/service";
import { createPosition } from "@/features/positions/service";
import { giveOwnConsent, publishNotice } from "@/features/privacy/service";
import { addAssignment, publishSchedule } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { createService } from "@/features/services/service";
import { createSwap } from "@/features/swaps/service";
import { createMyUnavailability } from "@/features/unavailability/service";
import { db } from "@/lib/db";
import {
    administeredChurch,
    apiKeyActorFor,
    deactivateChurchRow,
    instanceAdministrator,
    linkLogin,
    regularLogin,
} from "@test/db/factories";
import { HOME_ASSIGNMENTS_LIMIT, HOME_SWAPS_LIMIT } from "./schemas";
import { getChurchHome } from "./service";

async function setupActiveChurch() {
    const { church, context } = await administeredChurch({ timeZone: "UTC", defaultLanguage: "en" });
    await updateChurch(context.actor, church.id, {
        dataProtectionContact: { name: "Privacy Desk", email: "privacy@example.com" },
    });
    const adminCtx = await resolveChurchContext(context.actor, { id: church.id });
    await publishNotice(adminCtx, {});
    const sound = await createMinistry(adminCtx, { name: "Sound", icon: "audio-lines", color: "slate", description: null });
    const operator = await createPosition(adminCtx, sound.id, { name: "Operator", defaultCoverage: 1 });
    const projection = await createPosition(adminCtx, sound.id, { name: "Projection", defaultCoverage: 1 });
    return { church, adminCtx, sound, operator, projection };
}

async function addMember(
    adminCtx: Awaited<ReturnType<typeof resolveChurchContext>>,
    church: { id: string },
    ministryId: string,
    name: string,
    { giveConsent = true } = {},
) {
    const user = await regularLogin({ name });
    const link = await linkLogin(user.login, church);
    if (giveConsent) {
        await giveOwnConsent(user.actor, church.id, { version: 1, language: "en" });
    }
    await addMinistryPerson(adminCtx, ministryId, { personId: user.login.personId });
    const ctx = await resolveChurchContext(user.actor, { id: church.id });
    return { ...user, link, ctx };
}

describe("getChurchHome — personal section and read-only discipline", () => {
    afterEach(() => vi.useRealTimers());

    it("returns personal section for an active Link (with own Consent prompt, received/sent Swaps and Assignments), suppresses Consent for read API key, and omits personal for read-only Instance admin and deactivated Churches with zero writes", async () => {
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const { church, adminCtx, sound, operator, projection } = await setupActiveChurch();
        const alice = await addMember(adminCtx, church, sound.id, "Alice");
        const bob = await addMember(adminCtx, church, sound.id, "Bob", { giveConsent: false });

        const s1 = await createService(adminCtx, {
            name: "First Worship",
            localDate: "2028-06-02",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [
                {
                    ministryId: sound.id,
                    positions: [
                        { positionId: operator.id, coverageOverride: 1 },
                        { positionId: projection.id, coverageOverride: 1 },
                    ],
                },
            ],
        });
        const key1 = { serviceId: s1.id, ministryId: sound.id };
        await addAssignment(adminCtx, key1, { personId: alice.login.personId, positionId: operator.id });
        const pub1 = await publishSchedule(adminCtx, key1);
        const aliceAssign = pub1.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === alice.login.personId)!;

        // Give Bob consent temporarily to create a Handover, then reset Bob to awaiting Consent to test both Consent + Swap
        await giveOwnConsent(bob.actor, church.id, { version: 1, language: "en" });
        const swap = await createSwap(alice.ctx, {
            kind: "handover",
            requesterAssignmentId: aliceAssign.id,
            requesterSchedulePublishedAt: pub1.publishedAt!.toISOString(),
            recipientPersonId: bob.login.personId,
            reason: "Out of town",
        });
        await db.link.update({ where: { id: bob.link.id }, data: { consentState: "pending" } });

        // Bob (session): sees own Consent prompt, received Swap (with icon/color), empty Assignments, empty sentSwaps
        const bobSessionHome = await getChurchHome(bob.ctx);
        expect(bobSessionHome).toMatchObject({
            nextService: null,
            churchAttention: null,
            ministryAttention: null,
            personal: {
                consentPrompt: { minor: false, state: "pending", notice: { version: 1 } },
                receivedSwaps: {
                    total: 1,
                    hasMore: false,
                    items: [
                        expect.objectContaining({
                            id: swap.id,
                            kind: "handover",
                            reason: "Out of town",
                            canAccept: true,
                            canRefuse: true,
                            acceptBlocker: null,
                            ministry: { ministryId: sound.id, name: "Sound", icon: "audio-lines", color: "slate" },
                            conflicts: [],
                        }),
                    ],
                },
                assignments: { items: [], total: 0, pendingCount: 0, hasMore: false },
                sentSwaps: { items: [], total: 0, hasMore: false },
            },
        });

        // Bob (read API key): own Consent prompt is suppressed (null), received Swap still returned
        const bobKeyCtx = await resolveChurchContext(apiKeyActorFor(bob.login, ["read"]), { id: church.id });
        const bobKeyHome = await getChurchHome(bobKeyCtx);
        expect(bobKeyHome.personal?.consentPrompt).toBeNull();
        expect(bobKeyHome.personal?.receivedSwaps.items.map((s) => s.id)).toEqual([swap.id]);

        // Alice (session): sees her Assignment with urgencyBadge "tomorrow" and sent Swap
        const aliceHome = await getChurchHome(alice.ctx);
        expect(aliceHome.personal).toMatchObject({
            consentPrompt: null,
            receivedSwaps: { items: [], total: 0, hasMore: false },
            assignments: {
                total: 1,
                pendingCount: 1,
                hasMore: false,
                items: [
                    expect.objectContaining({
                        id: aliceAssign.id,
                        urgencyBadge: "tomorrow",
                        ministry: { ministryId: sound.id, name: "Sound", icon: "audio-lines", color: "slate" },
                    }),
                ],
            },
            sentSwaps: {
                total: 1,
                hasMore: false,
                items: [
                    expect.objectContaining({
                        id: swap.id,
                        canWithdraw: true,
                        ministry: { ministryId: sound.id, name: "Sound", icon: "audio-lines", color: "slate" },
                    }),
                ],
            },
        });

        // Advance time past Service start (2028-06-02 09:30Z):
        vi.setSystemTime(new Date("2028-06-02T09:30:00Z"));
        // Read-only Instance administrator without Link gets personal: null and does NOT run expireStartedSwaps
        const instanceAdmin = await instanceAdministrator();
        const readOnlyCtx = await resolveChurchContext(instanceAdmin.actor, { id: church.id });
        expect(await getChurchHome(readOnlyCtx)).toEqual({
            personal: null,
            nextService: null,
            churchAttention: null,
            ministryAttention: null,
        });
        expect((await db.swapRequest.findUniqueOrThrow({ where: { id: swap.id }, select: { status: true } })).status).toBe("pending");

        // Deactivated Church: personal: null and zero writes (still does NOT expire started Swaps)
        await deactivateChurchRow(church);
        const deactivatedCtx = await resolveChurchContext(instanceAdmin.actor, { id: church.id });
        expect(await getChurchHome(deactivatedCtx)).toEqual({
            personal: null,
            nextService: null,
            churchAttention: null,
            ministryAttention: null,
        });
        expect((await db.swapRequest.findUniqueOrThrow({ where: { id: swap.id }, select: { status: true } })).status).toBe("pending");

        // Reactivate Church: active Link loading Home lazily expires the started Swap (migrated from getHomeSwapSummary)
        await db.church.update({ where: { id: church.id }, data: { active: true } });
        const bobAfterStart = await getChurchHome(await resolveChurchContext(bob.actor, { id: church.id }));
        expect(bobAfterStart.personal?.receivedSwaps).toEqual({ items: [], total: 0, hasMore: false });
        expect(await db.swapRequest.findUniqueOrThrow({ where: { id: swap.id }, select: { status: true, voidReason: true } })).toEqual({
            status: "void",
            voidReason: "serviceStarted",
        });
    });

    it("orders received and sent Swaps by soonest affected Service (including targetAssignment earlier than requesterAssignment) and computes incoming Conflicts excluding outgoing Swap Assignment", async () => {
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const { church, adminCtx, sound, operator, projection } = await setupActiveChurch();
        const alice = await addMember(adminCtx, church, sound.id, "Alice");
        const bob = await addMember(adminCtx, church, sound.id, "Bob");
        const carol = await addMember(adminCtx, church, sound.id, "Carol");

        const mkService = async (name: string, localDate: string, startTime: string, endTime: string) => {
            const service = await createService(adminCtx, {
                name,
                localDate,
                startTime,
                endTime,
                endsNextDay: false,
                ministries: [
                    {
                        ministryId: sound.id,
                        positions: [
                            { positionId: operator.id, coverageOverride: 1 },
                            { positionId: projection.id, coverageOverride: 1 },
                        ],
                    },
                ],
            });
            return { service, key: { serviceId: service.id, ministryId: sound.id } };
        };

        // 3 Services on June 5, June 10, June 15
        const early = await mkService("June 5 Service", "2028-06-05", "09:00", "11:00");
        const mid = await mkService("June 10 Service", "2028-06-10", "09:00", "11:00");
        const late = await mkService("June 15 Service", "2028-06-15", "09:00", "11:00");

        // Bob holds early (June 5); Alice holds mid (June 10) and late (June 15); Carol holds mid (June 10)
        await addAssignment(adminCtx, early.key, { personId: bob.login.personId, positionId: operator.id });
        const pubEarly = await publishSchedule(adminCtx, early.key);
        const bobEarly = pubEarly.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === bob.login.personId)!;

        await addAssignment(adminCtx, mid.key, { personId: alice.login.personId, positionId: operator.id });
        const pubMid = await publishSchedule(adminCtx, mid.key);
        const aliceMid = pubMid.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === alice.login.personId)!;

        await addAssignment(adminCtx, late.key, { personId: alice.login.personId, positionId: projection.id });
        await addAssignment(adminCtx, late.key, { personId: carol.login.personId, positionId: operator.id });
        const pubLate = await publishSchedule(adminCtx, late.key);
        const aliceLate = pubLate.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === alice.login.personId)!;

        // Overlapping Service in another Ministry on June 15 (09:30-10:30) where Bob is scheduled, PLUS Bob unavailable on June 10
        const welcome = await createMinistry(adminCtx, { name: "Welcome", icon: "door-open", color: "amber", description: null });
        const welcomePos = implicitPositionId(welcome.id);
        await addMinistryPerson(adminCtx, welcome.id, { personId: bob.login.personId });
        const overlapLate = await createService(adminCtx, {
            name: "Youth June 15",
            localDate: "2028-06-15",
            startTime: "09:30",
            endTime: "10:30",
            endsNextDay: false,
            ministries: [{ ministryId: welcome.id, positions: [{ positionId: welcomePos }] }],
        });
        await addAssignment(
            adminCtx,
            { serviceId: overlapLate.id, ministryId: welcome.id },
            {
                personId: bob.login.personId,
                positionId: welcomePos,
            },
        );
        await publishSchedule(adminCtx, { serviceId: overlapLate.id, ministryId: welcome.id });

        await createMyUnavailability(bob.actor, {
            kind: "dates",
            startDate: "2028-06-10",
            endDate: "2028-06-10",
            reason: "Travel",
        });

        // Swap 1 (created first): Alice hands over June 10 -> soonest affected is June 10
        const handoverMid = await createSwap(alice.ctx, {
            kind: "handover",
            requesterAssignmentId: aliceMid.id,
            requesterSchedulePublishedAt: pubMid.publishedAt!.toISOString(),
            recipientPersonId: bob.login.personId,
            reason: null,
        });

        // Swap 2 (created second): Alice (June 15) swaps with Bob (June 5) -> targetAssignment (June 5) is EARLIER than requesterAssignment (June 15)!
        // Soonest affected is June 5, so Swap 2 MUST appear BEFORE Swap 1!
        const swapLateForEarly = await createSwap(alice.ctx, {
            kind: "swap",
            requesterAssignmentId: aliceLate.id,
            requesterSchedulePublishedAt: pubLate.publishedAt!.toISOString(),
            targetAssignmentId: bobEarly.id,
            targetSchedulePublishedAt: pubEarly.publishedAt!.toISOString(),
            reason: null,
        });

        // Verify Bob's receivedSwaps order: swapLateForEarly (June 5) BEFORE handoverMid (June 10)
        const bobHome = await getChurchHome(bob.ctx);
        expect(bobHome.personal?.receivedSwaps.items.map((s) => s.id)).toEqual([swapLateForEarly.id, handoverMid.id]);

        // Verify incoming Conflicts on Bob's received Swaps:
        // - swapLateForEarly: Bob moves into June 15 -> overlaps with Youth June 15 (assigned conflict)
        // - handoverMid: Bob moves into June 10 -> unavailable on June 10
        const [firstReceived, secondReceived] = bobHome.personal!.receivedSwaps.items;
        expect(firstReceived?.conflicts).toEqual([expect.objectContaining({ kind: "assigned", serviceName: "Youth June 15" })]);
        expect(secondReceived?.conflicts).toEqual([expect.objectContaining({ kind: "unavailable" })]);

        // Verify Alice's sentSwaps share the exact same soonest-service ordering
        const aliceHome = await getChurchHome(alice.ctx);
        expect(aliceHome.personal?.sentSwaps.items.map((s) => s.id)).toEqual([swapLateForEarly.id, handoverMid.id]);

        // Cross-position Swap on the same Service (June 20): Bob's outgoing Assignment is excluded from incoming Conflicts
        const sameDay = await mkService("June 20 Service", "2028-06-20", "09:00", "11:00");
        await addAssignment(adminCtx, sameDay.key, { personId: alice.login.personId, positionId: operator.id });
        await addAssignment(adminCtx, sameDay.key, { personId: bob.login.personId, positionId: projection.id });
        const pubSame = await publishSchedule(adminCtx, sameDay.key);
        const aliceSame = pubSame.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === alice.login.personId)!;
        const bobSame = pubSame.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === bob.login.personId)!;
        const sameServiceSwap = await createSwap(alice.ctx, {
            kind: "swap",
            requesterAssignmentId: aliceSame.id,
            requesterSchedulePublishedAt: pubSame.publishedAt!.toISOString(),
            targetAssignmentId: bobSame.id,
            targetSchedulePublishedAt: pubSame.publishedAt!.toISOString(),
            reason: null,
        });
        const bobHomeWithSameDay = await getChurchHome(bob.ctx);
        const sameDayItem = bobHomeWithSameDay.personal?.receivedSwaps.items.find((s) => s.id === sameServiceSwap.id);
        expect(sameDayItem?.conflicts).toEqual([]);
    });

    it("enforces caps of 20 Assignments and 50 received/sent Swaps with accurate totals and hasMore flags", async () => {
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const { church, adminCtx, sound } = await setupActiveChurch();
        const pos = implicitPositionId(sound.id);
        // Archive explicit positions isn't needed; just use operator via DB fixtures for speed on 51 rows
        const alice = await addMember(adminCtx, church, sound.id, "Alice");
        const bob = await addMember(adminCtx, church, sound.id, "Bob");

        // Create 51 future Services + Published Schedules + Assignments for Alice, and 51 Pending Handovers from Alice -> Bob
        const serviceData = Array.from({ length: HOME_SWAPS_LIMIT + 1 }, (_, i) => {
            const day = new Date(Date.UTC(2028, 5, 2 + i));
            const localDate = day.toISOString().slice(0, 10);
            return {
                churchId: church.id,
                name: `Service ${String(i + 1).padStart(2, "0")}`,
                localDate,
                startTime: "09:00",
                endTime: "10:00",
                endsNextDay: false,
                timeZone: "UTC",
                startsAt: new Date(`${localDate}T09:00:00Z`),
                endsAt: new Date(`${localDate}T10:00:00Z`),
            };
        });
        const services = await db.service.createManyAndReturn({ data: serviceData, select: { id: true } });
        const schedules = await db.schedule.createManyAndReturn({
            data: services.map((s) => ({
                serviceId: s.id,
                ministryId: sound.id,
                status: "published" as const,
                publishedAt: new Date("2028-06-01T12:00:00Z"),
                publishedPositions: [],
            })),
            select: { id: true },
        });
        const assignments = await db.assignment.createManyAndReturn({
            data: schedules.map((sc) => ({
                scheduleId: sc.id,
                linkId: alice.link.id,
                positionId: pos,
                status: "pending" as const,
            })),
            select: { id: true },
        });
        await db.swapRequest.createMany({
            data: assignments.map((a) => ({
                churchId: church.id,
                ministryId: sound.id,
                kind: "handover" as const,
                status: "pending" as const,
                requesterLinkId: alice.link.id,
                recipientLinkId: bob.link.id,
                requesterAssignmentId: a.id,
            })),
        });

        const aliceHome = await getChurchHome(alice.ctx);
        expect(aliceHome.personal?.assignments.items).toHaveLength(HOME_ASSIGNMENTS_LIMIT);
        expect(aliceHome.personal?.assignments.total).toBe(HOME_SWAPS_LIMIT + 1);
        expect(aliceHome.personal?.assignments.pendingCount).toBe(HOME_SWAPS_LIMIT + 1);
        expect(aliceHome.personal?.assignments.hasMore).toBe(true);
        expect(aliceHome.personal?.sentSwaps.items).toHaveLength(HOME_SWAPS_LIMIT);
        expect(aliceHome.personal?.sentSwaps.total).toBe(HOME_SWAPS_LIMIT + 1);
        expect(aliceHome.personal?.sentSwaps.hasMore).toBe(true);

        const bobHome = await getChurchHome(bob.ctx);
        expect(bobHome.personal?.receivedSwaps.items).toHaveLength(HOME_SWAPS_LIMIT);
        expect(bobHome.personal?.receivedSwaps.total).toBe(HOME_SWAPS_LIMIT + 1);
        expect(bobHome.personal?.receivedSwaps.hasMore).toBe(true);
    });

    it("denies callers without access to the Church", async () => {
        const { church, adminCtx } = await setupActiveChurch();
        const stranger = await regularLogin({ name: "Stranger" });
        await expect(resolveChurchContext(stranger.actor, { id: church.id })).rejects.toMatchObject({
            status: 404,
            code: "CHURCH_NOT_FOUND",
        });
        // Direct call to getChurchHome with empty churchRoles fails with 403
        await expect(
            getChurchHome({
                church: adminCtx.church,
                actor: stranger.actor,
                link: null,
                churchRoles: [],
            }),
        ).rejects.toMatchObject({ status: 403 });
    });
});
