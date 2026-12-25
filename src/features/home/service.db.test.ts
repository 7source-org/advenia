import { afterEach, describe, expect, it, vi } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, deleteMinistry, nameMinistryLeader, removeMinistryLeader } from "@/features/ministries/service";
import { runDueNotifications } from "@/features/notifications/service";
import { updatePerson } from "@/features/persons/service";
import { createPosition } from "@/features/positions/service";
import { giveOwnConsent, publishNotice, removePerson, requestConsent } from "@/features/privacy/service";
import { addAssignment, publishSchedule, resendAssignmentNotification, respondToAssignment } from "@/features/schedules/service";
import { implicitPositionId } from "@/features/services/plan";
import { createService, createServiceSeries, changeServiceStatus, updateService } from "@/features/services/service";
import { createSwap } from "@/features/swaps/service";
import { createMyUnavailability } from "@/features/unavailability/service";
import { listWebhookDeliveriesQuery } from "@/features/webhooks/schemas";
import { createWebhookEndpoint, listWebhookDeliveries } from "@/features/webhooks/service";
import { db } from "@/lib/db";
import {
    administeredChurch,
    apiKeyActorFor,
    deactivateChurchRow,
    instanceAdministrator,
    linkLogin,
    personWithoutLogin,
    regularLogin,
} from "@test/db/factories";
import { HOME_ASSIGNMENTS_LIMIT, HOME_CHURCH_ATTENTION_LIMIT, HOME_SWAPS_LIMIT } from "./schemas";
import {
    getChurchHome,
    homeSectionsOf,
    prepareChurchHome,
    readChurchAttention,
    readMinistryAttention,
    readNextService,
    readPersonalSection,
} from "./service";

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
            nextService: { service: { id: s1.id } },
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
        // Read-only Instance administrator without Link gets personal: null, still sees in-progress nextService, and does NOT run expireStartedSwaps
        const instanceAdmin = await instanceAdministrator();
        const readOnlyCtx = await resolveChurchContext(instanceAdmin.actor, { id: church.id });
        expect(await getChurchHome(readOnlyCtx)).toMatchObject({
            personal: null,
            nextService: { service: { id: s1.id, hasStarted: true } },
            churchAttention: null,
            ministryAttention: null,
        });
        expect((await db.swapRequest.findUniqueOrThrow({ where: { id: swap.id }, select: { status: true } })).status).toBe("pending");

        // Deactivated Church: personal: null, still sees nextService read-only, and zero writes (still does NOT expire started Swaps)
        await deactivateChurchRow(church);
        const deactivatedCtx = await resolveChurchContext(instanceAdmin.actor, { id: church.id });
        expect(await getChurchHome(deactivatedCtx)).toMatchObject({
            personal: null,
            nextService: { service: { id: s1.id, hasStarted: true } },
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

describe("getChurchHome — Next Service card and 4-week Service series materialization", () => {
    afterEach(() => vi.useRealTimers());

    it("materializes Service series occurrences across [today, today + 27 days] (not day +28) for a Person with no leadership role, records system-generated audit entries (userId: null), emits service.created idempotently, and stays strictly read-only on deactivated Churches", async () => {
        // 2028-06-01 is Thursday (weekday 4). Window [2028-06-01, 2028-06-28] has 4 Thursdays: Jun 1, Jun 8, Jun 15, Jun 22; Jun 29 is day +28 (excluded).
        vi.setSystemTime(new Date("2028-06-01T08:00:00Z"));
        const { church, adminCtx, sound } = await setupActiveChurch();
        const viewer = await addMember(adminCtx, church, sound.id, "Viewer");
        const endpoint = await createWebhookEndpoint(adminCtx, {
            url: "https://hooks.example.com/home-services",
            description: null,
            events: ["service.created"],
        });
        const series = await createServiceSeries(adminCtx, {
            name: "Thursday Prayer",
            weekday: 4,
            effectiveStartDate: "2028-06-01",
            startTime: "19:00",
            endTime: "20:00",
            endsNextDay: false,
        });

        // First load by a Person with no leadership role materializes all 4 occurrences in [today, today + 27 days]
        const firstHome = await getChurchHome(viewer.ctx);
        const materialized = await db.service.findMany({
            where: { churchId: church.id, seriesId: series.id, deletedAt: null },
            orderBy: { localDate: "asc" },
            select: { id: true, localDate: true },
        });
        expect(materialized.map((s) => s.localDate)).toEqual(["2028-06-01", "2028-06-08", "2028-06-15", "2028-06-22"]);
        expect(firstHome.nextService).toMatchObject({
            service: {
                id: materialized[0]!.id,
                name: "Thursday Prayer",
                localDate: "2028-06-01",
                startTime: "19:00",
                endTime: "20:00",
                endsNextDay: false,
                timeZone: "UTC",
                status: "scheduled",
                timeStatus: "resolved",
                hasStarted: false,
            },
            ministries: [],
        });

        // Audit entries for service.generate carry user: null (system-generated, never attributed to viewer)
        const audits = (await listChurchAuditLogs(adminCtx, listAuditLogsQuery.parse({}))).data;
        const generateAudits = audits.filter((a) => a.action === "service.generate");
        expect(generateAudits).toHaveLength(4);
        expect(generateAudits.every((a) => a.user === null)).toBe(true);

        // Webhook deliveries emitted once on insertion; second Home load is idempotent (no duplicate deliveries or audits)
        const firstDeliveries = await listWebhookDeliveries(adminCtx, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        expect(firstDeliveries.data).toHaveLength(4);

        await getChurchHome(viewer.ctx);
        const secondDeliveries = await listWebhookDeliveries(adminCtx, endpoint.id, listWebhookDeliveriesQuery.parse({}));
        expect(secondDeliveries.data).toHaveLength(4);
        const secondAudits = (await listChurchAuditLogs(adminCtx, listAuditLogsQuery.parse({}))).data.filter(
            (a) => a.action === "service.generate",
        );
        expect(secondAudits).toHaveLength(4);

        // Advance time by 7 days (to 2028-06-08T08:00:00Z -> Jun 29 enters [today, today + 27]), deactivate Church:
        // Home load by Instance admin must NOT materialize Jun 29 nor reconcile hours, yet still returns nextService read-only
        vi.setSystemTime(new Date("2028-06-08T08:00:00Z"));
        await db.service.update({
            where: { id: materialized[1]!.id },
            data: { timeRulesVersion: "1999a" },
        });
        await deactivateChurchRow(church);
        const instanceAdmin = await instanceAdministrator();
        const deactivatedHome = await getChurchHome(await resolveChurchContext(instanceAdmin.actor, { id: church.id }));
        expect(deactivatedHome.nextService?.service.id).toBe(materialized[1]!.id);
        expect(deactivatedHome.personal).toBeNull();

        const afterDeactivated = await db.service.findMany({
            where: { churchId: church.id, seriesId: series.id, deletedAt: null },
            orderBy: { localDate: "asc" },
            select: { localDate: true, timeRulesVersion: true },
        });
        expect(afterDeactivated.map((s) => s.localDate)).toEqual(["2028-06-01", "2028-06-08", "2028-06-15", "2028-06-22"]);
        expect(afterDeactivated[1]?.timeRulesVersion).toBe("1999a");
    });

    it("selects in-progress cross-midnight Services until endsAt, skips cancelled/paused/elapsed Services, breaks ties by (localDate, startTime, name, id), keeps unpublished next Services, and selects distant one-off and timePending Services", async () => {
        vi.setSystemTime(new Date("2028-06-02T00:30:00Z"));
        const { church, adminCtx, sound, operator } = await setupActiveChurch();
        const alice = await addMember(adminCtx, church, sound.id, "Alice");

        // Returns null when no eligible Service exists
        expect((await getChurchHome(alice.ctx)).nextService).toBeNull();

        // Cross-midnight Service on 2028-06-01 22:00 -> 01:00 next day (in progress at 2028-06-02 00:30Z)
        const overnight = await db.service.create({
            data: {
                churchId: church.id,
                name: "All-Night Vigil",
                localDate: "2028-06-01",
                startTime: "22:00",
                endTime: "01:00",
                endsNextDay: true,
                timeZone: "UTC",
                startsAt: new Date("2028-06-01T22:00:00Z"),
                endsAt: new Date("2028-06-02T01:00:00Z"),
            },
            select: { id: true },
        });
        // Earlier cancelled Service and paused Service must be skipped
        const cancelled = await createService(adminCtx, {
            name: "AAA Cancelled",
            localDate: "2028-06-02",
            startTime: "08:00",
            endTime: "09:00",
            endsNextDay: false,
            ministries: [],
        });
        await changeServiceStatus(adminCtx, cancelled.id, "cancel", cancelled.updatedAt);

        await db.service.create({
            data: {
                churchId: church.id,
                name: "AAA Paused",
                localDate: "2028-06-02",
                startTime: "08:00",
                endTime: "09:00",
                endsNextDay: false,
                timeZone: "UTC",
                startsAt: new Date("2028-06-02T08:00:00Z"),
                endsAt: new Date("2028-06-02T09:00:00Z"),
                pausedAt: new Date("2028-06-01T00:00:00Z"),
            },
        });

        // Two tied Services on 2028-06-03 09:00: "Alpha Service" (only Draft, no Published) vs "Beta Service" (Published)
        const beta = await createService(adminCtx, {
            name: "Beta Service",
            localDate: "2028-06-03",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: operator.id }] }],
        });
        await addAssignment(
            adminCtx,
            { serviceId: beta.id, ministryId: sound.id },
            { personId: alice.login.personId, positionId: operator.id },
        );
        await publishSchedule(adminCtx, { serviceId: beta.id, ministryId: sound.id });

        const alpha = await createService(adminCtx, {
            name: "Alpha Service",
            localDate: "2028-06-03",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: operator.id }] }],
        });
        // Add only a Draft Assignment to Alpha (never published)
        await addAssignment(
            adminCtx,
            { serviceId: alpha.id, ministryId: sound.id },
            { personId: alice.login.personId, positionId: operator.id },
        );

        // At 00:30Z: cross-midnight Vigil is still selected (hasStarted: true)
        expect((await getChurchHome(alice.ctx)).nextService).toMatchObject({
            service: { id: overnight.id, name: "All-Night Vigil", endsNextDay: true, hasStarted: true },
        });

        // At 01:00Z (exact endsAt): Vigil has ended; cancelled/paused are skipped; tie-break picks "Alpha Service" over "Beta Service" even though Alpha has only a Draft
        vi.setSystemTime(new Date("2028-06-02T01:00:00Z"));
        expect((await getChurchHome(alice.ctx)).nextService).toMatchObject({
            service: { id: alpha.id, name: "Alpha Service", hasStarted: false },
            ministries: [],
        });

        // Same name tie-break picks smaller id deterministically
        const alphaSecond = await createService(adminCtx, {
            name: "Alpha Service",
            localDate: "2028-06-03",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [],
        });
        const expectedFirstAlpha = [alpha.id, alphaSecond.id].sort()[0]!;
        expect((await getChurchHome(alice.ctx)).nextService?.service.id).toBe(expectedFirstAlpha);

        // Advance to Nov 2028 (real America/New_York DST fallback on 2028-11-05 01:30 repeats -04:00 / -05:00):
        // add an elapsed timePending Service, a genuine timePending Service within review window, and a distant one-off 60+ days ahead
        vi.setSystemTime(new Date("2028-11-05T05:00:00Z"));
        await db.service.create({
            data: {
                churchId: church.id,
                name: "Elapsed Pending",
                localDate: "2028-11-05",
                startTime: "01:30",
                endTime: "02:30",
                endsNextDay: false,
                timeZone: "America/New_York",
                startsAt: null,
                endsAt: null,
                startOffsets: ["-04:00", "-05:00"],
                startReviewUntil: new Date("2028-11-05T04:59:00Z"),
            },
        });
        await db.service.create({
            data: {
                churchId: church.id,
                name: "Elapsed Pending With Future End",
                localDate: "2028-11-05",
                startTime: "01:05",
                endTime: "02:30",
                endsNextDay: false,
                timeZone: "America/New_York",
                startsAt: null,
                endsAt: new Date("2028-11-05T07:30:00Z"),
                startOffsets: ["-04:00", "-05:00"],
                startReviewUntil: new Date("2028-11-05T04:59:00Z"),
            },
        });
        const pendingInWindow = await db.service.create({
            data: {
                churchId: church.id,
                name: "Pending Review Worship",
                localDate: "2028-11-05",
                startTime: "01:15",
                endTime: "01:45",
                endsNextDay: false,
                timeZone: "America/New_York",
                startsAt: null,
                endsAt: null,
                startOffsets: ["-04:00", "-05:00"],
                endOffsets: ["-04:00", "-05:00"],
                startReviewUntil: new Date("2028-11-05T06:15:00Z"),
            },
            select: { id: true },
        });
        const distant = await createService(adminCtx, {
            name: "Distant Conference",
            localDate: "2029-01-15",
            startTime: "10:00",
            endTime: "12:00",
            endsNextDay: false,
            ministries: [],
        });

        // timePending within review window is selected over distant one-off (and elapsed pending is skipped)
        expect((await getChurchHome(alice.ctx)).nextService).toMatchObject({
            service: { id: pendingInWindow.id, name: "Pending Review Worship", timeStatus: "pending" },
        });

        // Once review window passes, distant one-off Service beyond 4 weeks (60+ days ahead) is still selected
        vi.setSystemTime(new Date("2028-11-05T06:15:00Z"));
        expect((await getChurchHome(alice.ctx)).nextService).toMatchObject({
            service: { id: distant.id, name: "Distant Conference", localDate: "2029-01-15" },
        });
    });

    it("builds nextService.ministries from Published Schedules only, omits Drafts/Declined/empty Ministries, hides contacts, sets null for implicit Position, enforces schedulePeople Consent masking per viewer, and represents removed Persons cleanly", async () => {
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const { church, adminCtx, sound, operator } = await setupActiveChurch();
        const welcome = await createMinistry(adminCtx, { name: "Welcome", icon: "door-open", color: "amber", description: null });
        const music = await createMinistry(adminCtx, { name: "Music", icon: "music", color: "violet", description: null });
        const cleaning = await createMinistry(adminCtx, { name: "Cleaning", icon: "sparkles", color: "teal", description: null });
        const welcomePos = implicitPositionId(welcome.id);
        const musicPos = implicitPositionId(music.id);
        const cleaningPos = implicitPositionId(cleaning.id);

        // People: Alice (confirmed, consented), Bob (pending, awaiting Consent), Carol (declines), Dave (removed), Eve (Sound leader), Frank (Welcome leader), Gina (regular viewer)
        const alice = await addMember(adminCtx, church, sound.id, "Alice");
        const bob = await addMember(adminCtx, church, sound.id, "Bob", { giveConsent: false });
        const carol = await addMember(adminCtx, church, cleaning.id, "Carol");
        const dave = await addMember(adminCtx, church, welcome.id, "Dave");
        const eve = await addMember(adminCtx, church, sound.id, "Eve");
        const frank = await addMember(adminCtx, church, welcome.id, "Frank");
        const gina = await addMember(adminCtx, church, sound.id, "Gina");

        await addMinistryPerson(adminCtx, welcome.id, { personId: bob.login.personId });
        await addMinistryPerson(adminCtx, music.id, { personId: alice.login.personId });
        await addMinistryPerson(adminCtx, sound.id, { personId: carol.login.personId });
        await nameMinistryLeader(adminCtx, sound.id, { personId: eve.login.personId });
        await nameMinistryLeader(adminCtx, welcome.id, { personId: frank.login.personId });

        const eveCtx = await resolveChurchContext(eve.actor, { id: church.id });
        const frankCtx = await resolveChurchContext(frank.actor, { id: church.id });

        const svc = await createService(adminCtx, {
            name: "Sabbath Worship",
            localDate: "2028-06-03",
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [
                { ministryId: sound.id, positions: [{ positionId: operator.id, coverageOverride: 3 }] },
                { ministryId: welcome.id, positions: [{ positionId: welcomePos, coverageOverride: 2 }] },
                { ministryId: music.id, positions: [{ positionId: musicPos, coverageOverride: 1 }] },
                { ministryId: cleaning.id, positions: [{ positionId: cleaningPos, coverageOverride: 1 }] },
            ],
        });

        // Sound (Published): Alice (confirmed), Bob (pending, awaiting Consent), Carol (declined -> hidden)
        const soundKey = { serviceId: svc.id, ministryId: sound.id };
        await addAssignment(adminCtx, soundKey, { personId: alice.login.personId, positionId: operator.id });
        await addAssignment(adminCtx, soundKey, { personId: bob.login.personId, positionId: operator.id });
        await addAssignment(adminCtx, soundKey, { personId: carol.login.personId, positionId: operator.id });
        const pubSound = await publishSchedule(adminCtx, soundKey);
        const aliceSoundAsg = pubSound.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === alice.login.personId)!;
        const carolSoundAsg = pubSound.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === carol.login.personId)!;
        await respondToAssignment(alice.ctx, soundKey, aliceSoundAsg.id, { response: "confirm" });
        await respondToAssignment(carol.ctx, soundKey, carolSoundAsg.id, { response: "decline" });

        // Welcome (Published, implicit Position -> positionName: null): Bob (awaiting Consent) + Dave (removed once Service is in progress so his Assignment stays detached)
        const welcomeKey = { serviceId: svc.id, ministryId: welcome.id };
        await addAssignment(adminCtx, welcomeKey, { personId: bob.login.personId, positionId: welcomePos });
        await addAssignment(adminCtx, welcomeKey, { personId: dave.login.personId, positionId: welcomePos });
        await publishSchedule(adminCtx, welcomeKey);

        // Cleaning (Published, only Carol who declines -> omitted completely)
        const cleaningKey = { serviceId: svc.id, ministryId: cleaning.id };
        await addAssignment(adminCtx, cleaningKey, { personId: carol.login.personId, positionId: cleaningPos });
        const pubCleaning = await publishSchedule(adminCtx, cleaningKey);
        const carolCleanAsg = pubCleaning.positions.flatMap((p) => p.assignments)[0]!;
        await respondToAssignment(carol.ctx, cleaningKey, carolCleanAsg.id, { response: "decline" });

        // Music (Draft only -> omitted completely)
        await addAssignment(
            adminCtx,
            { serviceId: svc.id, ministryId: music.id },
            { personId: alice.login.personId, positionId: musicPos },
        );

        // Advance into the in-progress Service (09:30Z) and remove Dave -> his Assignment remains detached (linkId: null)
        vi.setSystemTime(new Date("2028-06-03T09:30:00Z"));
        await removePerson(adminCtx, dave.login.personId, { confirmation: "Dave" });

        // 1. Gina (Person with no leadership role): sees Sound then Welcome (nameKey ASC; Music & Cleaning omitted),
        // Bob is masked in BOTH Ministries, Carol declined is hidden, Dave removed has person: null & awaitingConsent: false, no email/phone
        const ginaHome = await getChurchHome(gina.ctx);
        expect(ginaHome.nextService?.ministries.map((m) => m.ministry)).toEqual([
            { id: sound.id, name: "Sound", icon: "audio-lines", color: "slate" },
            { id: welcome.id, name: "Welcome", icon: "door-open", color: "amber" },
        ]);
        const [ginaSound, ginaWelcome] = ginaHome.nextService!.ministries;
        expect(ginaSound!.scheduleId).toBe(pubSound.id);
        expect(ginaSound!.assignments).toEqual([
            {
                id: aliceSoundAsg.id,
                positionName: "Operator",
                status: "confirmed",
                person: { personId: alice.login.personId, name: "Alice", photo: null },
                awaitingConsent: false,
            },
            {
                id: expect.any(String),
                positionName: "Operator",
                status: "pending",
                person: null,
                awaitingConsent: true,
            },
        ]);
        expect(ginaWelcome!.assignments).toEqual([
            {
                id: expect.any(String),
                positionName: null,
                status: "pending",
                person: null,
                awaitingConsent: true,
            },
            {
                id: expect.any(String),
                positionName: null,
                status: "pending",
                person: null,
                awaitingConsent: false,
            },
        ]);

        // 2. Eve (Sound leader ONLY): sees Bob unmasked in Sound, masked in Welcome, and NEVER sees email/phone
        const eveHome = await getChurchHome(eveCtx);
        const [eveSound, eveWelcome] = eveHome.nextService!.ministries;
        const eveBobSound = eveSound!.assignments.find((a) => a.awaitingConsent)!;
        expect(eveBobSound.person).toEqual({ personId: bob.login.personId, name: "Bob", photo: null });
        expect("email" in (eveBobSound.person ?? {})).toBe(false);
        expect("phone" in (eveBobSound.person ?? {})).toBe(false);
        expect(eveWelcome!.assignments.find((a) => a.awaitingConsent)?.person).toBeNull();

        // 3. Frank (Welcome leader ONLY): sees Bob masked in Sound, unmasked in Welcome
        const frankHome = await getChurchHome(frankCtx);
        expect(frankHome.nextService!.ministries[0]!.assignments.find((a) => a.awaitingConsent)?.person).toBeNull();
        expect(frankHome.nextService!.ministries[1]!.assignments.find((a) => a.awaitingConsent)?.person).toEqual({
            personId: bob.login.personId,
            name: "Bob",
            photo: null,
        });

        // 4. Church administrator: sees Bob unmasked in BOTH Ministries, still contact-free (no email/phone)
        const adminHome = await getChurchHome(adminCtx);
        for (const min of adminHome.nextService!.ministries) {
            const bobAsg = min.assignments.find((a) => a.awaitingConsent)!;
            expect(bobAsg.person).toEqual({ personId: bob.login.personId, name: "Bob", photo: null });
            expect("email" in (bobAsg.person ?? {})).toBe(false);
            expect("phone" in (bobAsg.person ?? {})).toBe(false);
        }

        // 5. Bob himself: sees himself unmasked in BOTH Ministries
        const bobHome = await getChurchHome(bob.ctx);
        for (const min of bobHome.nextService!.ministries) {
            expect(min.assignments.find((a) => a.awaitingConsent)?.person).toEqual({
                personId: bob.login.personId,
                name: "Bob",
                photo: null,
            });
        }

        // 6. Read-only Instance administrator: sees Bob masked in BOTH Ministries
        const instAdmin = await instanceAdministrator();
        const instHome = await getChurchHome(await resolveChurchContext(instAdmin.actor, { id: church.id }));
        for (const min of instHome.nextService!.ministries) {
            expect(min.assignments.find((a) => a.awaitingConsent)?.person).toBeNull();
        }
    });
});

describe("getChurchHome — Church administrator attention queue", () => {
    afterEach(() => vi.useRealTimers());

    it("gates churchAttention to Church administrators on active Churches (session and read API key), flips privacySetupNeeded on v1 publish, and omits retentionMismatch", async () => {
        vi.setSystemTime(new Date("2028-07-01T12:00:00Z"));
        const { church, context } = await administeredChurch({ timeZone: "UTC", defaultLanguage: "en" });
        const sound = await createMinistry(context, { name: "Sound", icon: "audio-lines", color: "slate", description: null });

        // Leader (ministryLeader only, not Church admin) and regular member
        const leader = await regularLogin({ name: "Leader" });
        await linkLogin(leader.login, church);
        await nameMinistryLeader(context, sound.id, { personId: leader.login.personId });
        const member = await regularLogin({ name: "Member" });
        await linkLogin(member.login, church);
        const instAdmin = await instanceAdministrator();

        // Before Privacy notice v1: Church admin gets privacySetupNeeded: true (session and read API key)
        const adminBefore = await getChurchHome(context);
        expect(adminBefore.churchAttention).toEqual({
            privacySetupNeeded: true,
            timePendingServices: { items: [], total: 0, hasMore: false },
            leaderlessMinistries: { items: [], total: 0, hasMore: false },
            consentPendingCount: expect.any(Number),
            whatsAppDisconnectedSince: null,
        });
        expect("retentionMismatch" in (adminBefore.churchAttention ?? {})).toBe(false);

        const adminReadKey = apiKeyActorFor({ id: context.actor.userId, role: context.actor.role }, ["read"]);
        const adminKeyBefore = await getChurchHome(await resolveChurchContext(adminReadKey, { id: church.id }));
        expect(adminKeyBefore.churchAttention).toEqual(adminBefore.churchAttention);

        // Ministry leader only, regular member, and read-only Instance admin all get churchAttention: null
        expect((await getChurchHome(await resolveChurchContext(leader.actor, { id: church.id }))).churchAttention).toBeNull();
        expect((await getChurchHome(await resolveChurchContext(member.actor, { id: church.id }))).churchAttention).toBeNull();
        expect((await getChurchHome(await resolveChurchContext(instAdmin.actor, { id: church.id }))).churchAttention).toBeNull();

        // Publish Privacy notice v1 -> privacySetupNeeded flips to false; even if retentionDays changes to create a retentionMismatch, Home never includes retentionMismatch
        await updateChurch(context.actor, church.id, {
            dataProtectionContact: { name: "Privacy Desk", email: "privacy@example.com" },
        });
        const freshAdmin = await resolveChurchContext(context.actor, { id: church.id });
        await publishNotice(freshAdmin, {});
        await updateChurch(context.actor, church.id, { retentionMonths: 6 });

        const adminAfter = await getChurchHome(await resolveChurchContext(context.actor, { id: church.id }));
        expect(adminAfter.churchAttention).toMatchObject({
            privacySetupNeeded: false,
            timePendingServices: { items: [], total: 0, hasMore: false },
            leaderlessMinistries: { items: [], total: 0, hasMore: false },
        });
        expect("retentionMismatch" in (adminAfter.churchAttention ?? {})).toBe(false);

        // Deactivated Church -> churchAttention is null even for an Instance admin who also holds a Church administrator Link
        await linkLogin(instAdmin.login, church, { churchAdministrator: true });
        await deactivateChurchRow(church);
        expect((await getChurchHome(await resolveChurchContext(instAdmin.actor, { id: church.id }))).churchAttention).toBeNull();
    });

    it("surfaces uncapped-horizon timePendingServices in chronological order, excludes cancelled/paused/deleted/elapsed-review Services, and caps at 50 with hasMore", async () => {
        // Set clock to 2028-09-01: 2028-11-05 (America/New_York DST fallback 01:30 repeats) is 65 days ahead (beyond 4 weeks)
        vi.setSystemTime(new Date("2028-09-01T12:00:00Z"));
        const { church, adminCtx } = await setupActiveChurch();

        // Eligible: distant timePending Service (> 60 days ahead, start pending with active review window)
        const distantPending = await db.service.create({
            data: {
                churchId: church.id,
                name: "Distant Fallback Worship",
                localDate: "2028-11-05",
                startTime: "01:30",
                endTime: "02:30",
                endsNextDay: false,
                timeZone: "America/New_York",
                startsAt: null,
                endsAt: new Date("2028-11-05T07:30:00Z"),
                startOffsets: ["-04:00", "-05:00"],
                startReviewUntil: new Date("2028-11-05T06:30:00Z"),
            },
            select: { id: true },
        });
        // Eligible: resolved future start + pending end (endsAt: null, startsAt > now)
        const endPending = await db.service.create({
            data: {
                churchId: church.id,
                name: "AAA End Pending",
                localDate: "2028-11-05",
                startTime: "01:00",
                endTime: "01:30",
                endsNextDay: false,
                timeZone: "America/New_York",
                startsAt: new Date("2028-11-05T05:00:00Z"),
                endsAt: null,
                endOffsets: ["-04:00", "-05:00"],
            },
            select: { id: true },
        });
        // Excluded: cancelled, paused, deleted, resolved, and elapsed review window
        await db.service.createMany({
            data: [
                {
                    churchId: church.id,
                    name: "Cancelled Pending",
                    localDate: "2028-11-05",
                    startTime: "01:30",
                    endTime: "02:30",
                    endsNextDay: false,
                    timeZone: "America/New_York",
                    startsAt: null,
                    endsAt: null,
                    startOffsets: ["-04:00", "-05:00"],
                    startReviewUntil: new Date("2028-11-05T06:30:00Z"),
                    cancelledAt: new Date("2028-09-01T10:00:00Z"),
                },
                {
                    churchId: church.id,
                    name: "Paused Pending",
                    localDate: "2028-11-05",
                    startTime: "01:30",
                    endTime: "02:30",
                    endsNextDay: false,
                    timeZone: "America/New_York",
                    startsAt: null,
                    endsAt: null,
                    startOffsets: ["-04:00", "-05:00"],
                    startReviewUntil: new Date("2028-11-05T06:30:00Z"),
                    pausedAt: new Date("2028-09-01T10:00:00Z"),
                },
                {
                    churchId: church.id,
                    name: "Deleted Pending",
                    localDate: "2028-11-05",
                    startTime: "01:30",
                    endTime: "02:30",
                    endsNextDay: false,
                    timeZone: "America/New_York",
                    startsAt: null,
                    endsAt: null,
                    startOffsets: ["-04:00", "-05:00"],
                    startReviewUntil: new Date("2028-11-05T06:30:00Z"),
                    deletedAt: new Date("2028-09-01T10:00:00Z"),
                },
                {
                    churchId: church.id,
                    name: "Elapsed Review Pending",
                    localDate: "2028-08-01",
                    startTime: "01:30",
                    endTime: "02:30",
                    endsNextDay: false,
                    timeZone: "America/New_York",
                    startsAt: null,
                    endsAt: null,
                    startOffsets: ["-04:00", "-05:00"],
                    startReviewUntil: new Date("2028-09-01T11:59:00Z"),
                },
                {
                    churchId: church.id,
                    name: "Normal Resolved Service",
                    localDate: "2028-09-02",
                    startTime: "09:00",
                    endTime: "10:00",
                    endsNextDay: false,
                    timeZone: "UTC",
                    startsAt: new Date("2028-09-02T09:00:00Z"),
                    endsAt: new Date("2028-09-02T10:00:00Z"),
                },
            ],
        });

        const firstHome = await getChurchHome(adminCtx);
        expect(firstHome.churchAttention?.timePendingServices).toMatchObject({
            total: 2,
            hasMore: false,
            items: [
                { id: endPending.id, name: "AAA End Pending", timeStatus: "pending" },
                { id: distantPending.id, name: "Distant Fallback Worship", timeStatus: "pending" },
            ],
        });

        // Add 50 more pending Services on 2029-03-11 (America/New_York DST spring-forward 02:30 skipped) -> total 52, capped at 50 with hasMore: true
        await db.service.createMany({
            data: Array.from({ length: HOME_CHURCH_ATTENTION_LIMIT }, (_, index) => ({
                churchId: church.id,
                name: `Spring Skipped ${String(index + 1).padStart(2, "0")}`,
                localDate: "2029-03-11",
                startTime: "02:30",
                endTime: "03:30",
                endsNextDay: false,
                timeZone: "America/New_York",
                startsAt: null,
                endsAt: new Date("2029-03-11T07:30:00Z"),
                startOffsets: [],
                startReviewUntil: new Date("2029-03-11T07:30:00Z"),
            })),
        });

        const cappedHome = await getChurchHome(adminCtx);
        expect(cappedHome.churchAttention?.timePendingServices.total).toBe(HOME_CHURCH_ATTENTION_LIMIT + 2);
        expect(cappedHome.churchAttention?.timePendingServices.items).toHaveLength(HOME_CHURCH_ATTENTION_LIMIT);
        expect(cappedHome.churchAttention?.timePendingServices.hasMore).toBe(true);
        expect(cappedHome.churchAttention?.timePendingServices.items[0]?.id).toBe(endPending.id);
        expect(cappedHome.churchAttention?.timePendingServices.items[1]?.id).toBe(distantPending.id);
    });

    it("surfaces leaderlessMinistries ordered by nameKey ASC (including deactivated/removed sole leaders), excludes deleted/led Ministries, and caps at 50 with hasMore", async () => {
        vi.setSystemTime(new Date("2028-07-01T12:00:00Z"));
        const { church, adminCtx, sound } = await setupActiveChurch();
        const welcome = await createMinistry(adminCtx, { name: "Welcome", icon: "door-open", color: "amber", description: null });
        const music = await createMinistry(adminCtx, { name: "Music", icon: "music", color: "violet", description: null });
        const audio = await createMinistry(adminCtx, { name: "Audio", icon: "mic", color: "teal", description: null });
        const deletedMin = await createMinistry(adminCtx, { name: "AAA Deleted", icon: "sparkles", color: "slate", description: null });
        await deleteMinistry(adminCtx, deletedMin.id);

        // Give Sound an active leader -> excluded
        const activeLeader = await addMember(adminCtx, church, sound.id, "Active Leader");
        await nameMinistryLeader(adminCtx, sound.id, { personId: activeLeader.login.personId });

        // Give Welcome a leader, then deactivate that leader's Link -> Welcome becomes leaderless
        const deactivatedLeader = await addMember(adminCtx, church, welcome.id, "Deactivated Leader");
        await nameMinistryLeader(adminCtx, welcome.id, { personId: deactivatedLeader.login.personId });
        await updatePerson(adminCtx, deactivatedLeader.login.personId, { active: false });

        // Give Music a leader, then remove that leader from Music -> Music becomes leaderless
        const removedLeader = await addMember(adminCtx, church, music.id, "Removed Leader");
        await nameMinistryLeader(adminCtx, music.id, { personId: removedLeader.login.personId });
        await removeMinistryLeader(adminCtx, music.id, removedLeader.login.personId);

        // Audio never had a leader -> leaderless
        // Expected order (nameKey ASC): Audio, Music, Welcome (Sound has active leader; AAA Deleted is logically deleted)
        const home = await getChurchHome(adminCtx);
        expect(home.churchAttention?.leaderlessMinistries).toEqual({
            total: 3,
            hasMore: false,
            items: [
                { id: audio.id, name: "Audio", icon: "mic", color: "teal" },
                { id: music.id, name: "Music", icon: "music", color: "violet" },
                { id: welcome.id, name: "Welcome", icon: "door-open", color: "amber" },
            ],
        });

        // Add 50 more leaderless Ministries -> total 53, capped at 50 with hasMore: true
        await db.ministry.createMany({
            data: Array.from({ length: HOME_CHURCH_ATTENTION_LIMIT }, (_, index) => {
                const name = `Zeta Ministry ${String(index + 1).padStart(2, "0")}`;
                return {
                    churchId: church.id,
                    name,
                    nameKey: name.toLowerCase(),
                    icon: "sparkles",
                    color: "slate",
                };
            }),
        });

        const cappedHome = await getChurchHome(adminCtx);
        expect(cappedHome.churchAttention?.leaderlessMinistries.total).toBe(HOME_CHURCH_ATTENTION_LIMIT + 3);
        expect(cappedHome.churchAttention?.leaderlessMinistries.items).toHaveLength(HOME_CHURCH_ATTENTION_LIMIT);
        expect(cappedHome.churchAttention?.leaderlessMinistries.hasMore).toBe(true);
        expect(cappedHome.churchAttention?.leaderlessMinistries.items.slice(0, 3).map((m) => m.name)).toEqual([
            "Audio",
            "Music",
            "Welcome",
        ]);
    });

    it("counts active Links with notRequested, pending, and expired Consent when requireConsent is true, excludes given and inactive Links, and returns null when requireConsent is false", async () => {
        vi.setSystemTime(new Date("2028-07-01T12:00:00Z"));
        const { church, adminCtx, sound } = await setupActiveChurch();
        // Ensure Church administrator has already given Consent so only our explicit test fixtures remain pending
        await giveOwnConsent(adminCtx.actor, church.id, { version: 1, language: "en" });

        // 1. Active Link with consentState = "notRequested" -> counted
        await addMember(adminCtx, church, sound.id, "Not Requested", { giveConsent: false });

        // 2. Active Link with consentState = "pending" (fresh request) -> counted
        const pendingUser = await addMember(adminCtx, church, sound.id, "Pending Request", { giveConsent: false });
        await requestConsent(adminCtx, pendingUser.login.personId);

        // 3. Active Link with expired Consent request (sent > 30 days ago) -> counted
        const expiredUser = await addMember(adminCtx, church, sound.id, "Expired Request", { giveConsent: false });
        await requestConsent(adminCtx, expiredUser.login.personId);
        await db.link.update({
            where: { id: expiredUser.link.id },
            data: { consentExpiresAt: new Date("2028-06-01T00:00:00Z") },
        });

        // 4. Active Link with consentState = "given" -> excluded
        await addMember(adminCtx, church, sound.id, "Already Given", { giveConsent: true });

        // 5. Inactive Link with consentState = "notRequested" -> excluded
        const inactiveUser = await addMember(adminCtx, church, sound.id, "Inactive Pending", { giveConsent: false });
        await updatePerson(adminCtx, inactiveUser.login.personId, { active: false });

        const withRequireConsent = await getChurchHome(await resolveChurchContext(adminCtx.actor, { id: church.id }));
        expect(withRequireConsent.churchAttention?.consentPendingCount).toBe(3);

        // Turn requireConsent off -> consentPendingCount becomes null
        await updateChurch(adminCtx.actor, church.id, { requireConsent: false });
        const withoutRequireConsent = await getChurchHome(await resolveChurchContext(adminCtx.actor, { id: church.id }));
        expect(withoutRequireConsent.churchAttention?.consentPendingCount).toBeNull();
    });
});

describe("getChurchHome — Ministry planning and coverage", () => {
    afterEach(() => vi.useRealTimers());

    it("shows only planned future Services through local day 27, with own-led Ministries first", async () => {
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const { church, adminCtx, sound, operator } = await setupActiveChurch();
        const music = await createMinistry(adminCtx, { name: "Music", icon: "music", color: "violet", description: null });
        const leader = await addMember(adminCtx, church, sound.id, "Sound leader");
        const member = await addMember(adminCtx, church, sound.id, "Member");
        await nameMinistryLeader(adminCtx, sound.id, { personId: leader.login.personId });
        await addMinistryPerson(adminCtx, sound.id, { personId: adminCtx.link!.personId });
        await nameMinistryLeader(adminCtx, sound.id, { personId: adminCtx.link!.personId });
        const admin = await resolveChurchContext(adminCtx.actor, { id: church.id });
        const leaderCtx = await resolveChurchContext(leader.actor, { id: church.id });
        const create = (localDate: string, ministries: Parameters<typeof createService>[1]["ministries"]) =>
            createService(admin, { name: localDate, localDate, startTime: "09:00", endTime: "10:00", endsNextDay: false, ministries });
        const plan = [
            { ministryId: sound.id, positions: [{ positionId: operator.id, coverageOverride: 1 }] },
            { ministryId: music.id, positions: [{ positionId: implicitPositionId(music.id), coverageOverride: 1 }] },
        ];
        await create("2028-06-02", []);
        const edge = await create("2028-06-28", plan);
        await create("2028-06-29", plan);

        const groups = (await getChurchHome(admin)).ministryAttention;
        expect(groups).toMatchObject([
            {
                ministry: { id: sound.id },
                isOwnLed: true,
                missingOrDraftSchedules: [{ service: { id: edge.id }, status: "absent", scheduleId: null, publishBlockers: [] }],
            },
            { ministry: { id: music.id }, isOwnLed: false, missingOrDraftSchedules: [{ service: { id: edge.id }, status: "absent" }] },
        ]);
        expect((await getChurchHome(leaderCtx)).ministryAttention).toMatchObject([{ ministry: { id: sound.id }, isOwnLed: true }]);
        expect((await getChurchHome(member.ctx)).ministryAttention).toBeNull();
        const instance = await instanceAdministrator();
        expect((await getChurchHome(await resolveChurchContext(instance.actor, { id: church.id }))).ministryAttention).toBeNull();

        const instanceLink = await linkLogin(instance.login, church);
        await nameMinistryLeader(adminCtx, music.id, { personId: instanceLink.personId });
        expect((await getChurchHome(await resolveChurchContext(instance.actor, { id: church.id }))).ministryAttention).toMatchObject([
            { ministry: { id: music.id }, isOwnLed: true },
        ]);

        vi.setSystemTime(new Date("2028-06-29T09:00:00Z"));
        expect((await getChurchHome(admin)).ministryAttention).toEqual([]);
        await deactivateChurchRow(church);
        expect((await getChurchHome(await resolveChurchContext(instance.actor, { id: church.id }))).ministryAttention).toBeNull();
    });

    it("allocates each shortage to the latest declines before showing uncovered vacancies", async () => {
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const { church, adminCtx } = await setupActiveChurch();
        const sound = await createMinistry(adminCtx, { name: "Welcome", icon: "door-open", color: "amber", description: null });
        const positionId = implicitPositionId(sound.id);
        const [keeper, first, last] = await Promise.all(
            ["Keeper", "First", "Last"].map((name) => addMember(adminCtx, church, sound.id, name)),
        );
        const targets = [1, 2, 3, 2, 2];
        const services = [];
        for (const [index, target] of targets.entries()) {
            const service = await createService(adminCtx, {
                name: `Worship ${index}`,
                localDate: `2028-06-0${index + 2}`,
                startTime: "09:00",
                endTime: "10:00",
                endsNextDay: false,
                ministries: [{ ministryId: sound.id, positions: [{ positionId, coverageOverride: target }] }],
            });
            services.push(service);
            const key = { serviceId: service.id, ministryId: sound.id };
            await addAssignment(adminCtx, key, { personId: keeper.login.personId, positionId });
            if (index === 4) continue;
            await addAssignment(adminCtx, key, { personId: first.login.personId, positionId });
            if (index === 3) await addAssignment(adminCtx, key, { personId: last.login.personId, positionId });
            const published = await publishSchedule(adminCtx, key);
            for (const participant of [keeper, first, last]) {
                const assignment = published.positions[0].assignments.find(({ person }) => person?.personId === participant.login.personId);
                if (!assignment) continue;
                await respondToAssignment(participant.ctx, key, assignment.id, {
                    response: participant === keeper ? "confirm" : "decline",
                });
            }
        }
        const [full, replaced, shortage, repeated, draft] = services;
        const [group] = (await getChurchHome(adminCtx)).ministryAttention!;
        expect(group.missingOrDraftSchedules).toMatchObject([{ service: { id: draft.id }, status: "draft", publishBlockers: [] }]);
        expect(group.vacantPositions).toMatchObject([
            { service: { id: shortage.id }, target: 3, filled: 1, remainingVacancies: 1 },
            { service: { id: draft.id }, positionName: null, scheduleStatus: "draft", remainingVacancies: 1 },
        ]);
        expect(group.declinedAwaitingReplacement).toMatchObject([
            { service: { id: replaced.id }, person: { name: "First" } },
            { service: { id: shortage.id }, person: { name: "First" } },
            { service: { id: repeated.id }, person: { name: "Last" } },
        ]);
        expect(group.declinedAwaitingReplacement.some(({ service }) => service.id === full.id)).toBe(false);
        expect(Object.keys(group.declinedAwaitingReplacement[0].person!).sort()).toEqual(["name", "personId", "photo"]);
    });
});

describe("getChurchHome — live Ministry attention", () => {
    afterEach(() => vi.useRealTimers());

    it("keeps all four live categories on an overnight Service until its exact end", async () => {
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const { church, adminCtx, sound, operator } = await setupActiveChurch();
        await updateChurch(adminCtx.actor, church.id, { confirmationDeadlineDays: null });
        const context = await resolveChurchContext(adminCtx.actor, { id: church.id });
        const pending = await addMember(context, church, sound.id, "Pending");
        const awaiting = await addMember(context, church, sound.id, "Awaiting", { giveConsent: false });
        const { person: unreached } = await personWithoutLogin(church, { name: "Unreached", email: null });
        await db.link.update({
            where: { personId_churchId: { personId: unreached.id, churchId: church.id } },
            data: { consentState: "given" },
        });
        const overnight = await createService(context, {
            name: "Overnight",
            localDate: "2028-06-02",
            startTime: "23:00",
            endTime: "01:30",
            endsNextDay: true,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: operator.id, coverageOverride: 4 }] }],
        });
        const key = { serviceId: overnight.id, ministryId: sound.id };
        await addAssignment(context, key, { personId: pending.login.personId, positionId: operator.id });
        await addAssignment(context, key, { personId: awaiting.login.personId, positionId: operator.id });
        await addAssignment(context, key, { personId: unreached.id, positionId: operator.id });
        await publishSchedule(context, key);
        const unavailable = await createMyUnavailability(pending.actor, {
            kind: "dates",
            startDate: "2028-06-02",
            endDate: "2028-06-03",
            reason: "Private reason",
        });

        expect((await getChurchHome(context)).ministryAttention?.[0].vacantPositions).toMatchObject([
            { service: { id: overnight.id, hasStarted: false }, remainingVacancies: 1 },
        ]);
        vi.setSystemTime(new Date("2028-06-01T12:11:00Z"));
        await runDueNotifications();
        vi.setSystemTime(new Date("2028-06-03T00:30:00Z"));
        const attention = (await getChurchHome(context)).ministryAttention;
        expect(attention).toMatchObject([
            {
                vacantPositions: [],
                declinedAwaitingReplacement: [],
                missingOrDraftSchedules: [],
                pendingFollowUp: [
                    {
                        service: { id: overnight.id, hasStarted: true },
                        daysUntil: -1,
                        overdue: false,
                        confirmationDeadline: null,
                        person: { name: "Pending" },
                    },
                    {
                        service: { id: overnight.id, hasStarted: true },
                        daysUntil: -1,
                        overdue: false,
                        confirmationDeadline: null,
                        person: { name: "Unreached" },
                    },
                ],
                notNotified: [{ service: { id: overnight.id }, person: { personId: unreached.id } }],
                awaitingConsent: [{ service: { id: overnight.id }, scheduleStatus: "published", person: { name: "Awaiting" } }],
                conflicts: [{ service: { id: overnight.id }, conflicts: [{ kind: "unavailable", unavailabilityId: unavailable.id }] }],
            },
        ]);
        expect(attention?.[0].conflicts[0].conflicts).toEqual([{ kind: "unavailable", unavailabilityId: unavailable.id }]);
        vi.setSystemTime(new Date("2028-06-03T01:30:00Z"));
        expect((await getChurchHome(context)).ministryAttention).toEqual([]);
    });

    it("tracks an ongoing Service in its original time zone after the Church enters a new local date", async () => {
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const { church, adminCtx, sound, operator } = await setupActiveChurch();
        await updateChurch(adminCtx.actor, church.id, { timeZone: "America/Los_Angeles", confirmationDeadlineDays: null });
        const context = await resolveChurchContext(adminCtx.actor, { id: church.id });
        const pending = await addMember(context, church, sound.id, "Pending");
        const service = await createService(context, {
            name: "Evening worship",
            localDate: "2028-06-02",
            startTime: "23:15",
            endTime: "23:45",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: operator.id }] }],
        });
        const key = { serviceId: service.id, ministryId: sound.id };
        await addAssignment(context, key, { personId: pending.login.personId, positionId: operator.id });
        await publishSchedule(context, key);
        vi.setSystemTime(new Date("2028-06-03T06:30:00Z"));
        await updateChurch(context.actor, church.id, { timeZone: "America/Chicago" });

        const moved = await resolveChurchContext(context.actor, { id: church.id });
        expect((await getChurchHome(moved)).ministryAttention).toMatchObject([
            { pendingFollowUp: [{ service: { id: service.id, hasStarted: true }, daysUntil: 0 }] },
        ]);
        vi.setSystemTime(new Date("2028-06-03T06:45:00Z"));
        expect((await getChurchHome(moved)).ministryAttention).toEqual([]);
    });

    it("uses the configured deadline or the seven-day fallback for pending follow-up", async () => {
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const { church, adminCtx, sound, operator } = await setupActiveChurch();
        const member = await addMember(adminCtx, church, sound.id, "Member");
        const dates = ["2028-06-04", "2028-06-08", "2028-06-09", "2028-06-10"];
        const services = [];
        for (const localDate of dates) {
            const service = await createService(adminCtx, {
                name: localDate,
                localDate,
                startTime: "09:00",
                endTime: "10:00",
                endsNextDay: false,
                ministries: [{ ministryId: sound.id, positions: [{ positionId: operator.id }] }],
            });
            const key = { serviceId: service.id, ministryId: sound.id };
            await addAssignment(adminCtx, key, { personId: member.login.personId, positionId: operator.id });
            const schedule = await publishSchedule(adminCtx, key);
            services.push({ service, schedule });
        }
        const [futureDeadline, sevenDays, eightDays, overdue] = services;
        await db.schedule.update({ where: { id: futureDeadline.schedule.id! }, data: { confirmationDeadlineDate: "2028-06-02" } });
        await db.schedule.update({ where: { id: overdue.schedule.id! }, data: { confirmationDeadlineDate: "2028-05-31" } });
        const attention = (await getChurchHome(adminCtx)).ministryAttention;
        expect(attention?.[0].pendingFollowUp).toMatchObject([
            { service: { id: sevenDays.service.id }, daysUntil: 7, overdue: false, confirmationDeadline: null },
            { service: { id: overdue.service.id }, daysUntil: 9, overdue: true, confirmationDeadline: "2028-05-31" },
        ]);

        await db.link.update({ where: { id: member.link.id }, data: { consentState: "pending" } });
        const awaiting = (await getChurchHome(adminCtx)).ministryAttention;
        expect(awaiting?.[0].pendingFollowUp).toEqual([]);
        expect(awaiting?.[0].awaitingConsent.map(({ service }) => service.id)).toEqual(
            [futureDeadline, sevenDays, eightDays, overdue].map(({ service }) => service.id),
        );
        await updateChurch(adminCtx.actor, church.id, { requireConsent: false });
        const noConsent = await resolveChurchContext(adminCtx.actor, { id: church.id });
        expect((await getChurchHome(noConsent)).ministryAttention?.[0].awaitingConsent).toEqual([]);
    });

    it("waits for the notification quiet window, suppresses a failure during time review and clears it on resend", async () => {
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const { church, adminCtx, sound, operator } = await setupActiveChurch();
        await updateChurch(adminCtx.actor, church.id, { requireConsent: false });
        const context = await resolveChurchContext(adminCtx.actor, { id: church.id });
        const { person } = await personWithoutLogin(church, { name: "Unreached", email: null });
        const service = await createService(context, {
            name: "Worship",
            localDate: "2028-06-02",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: operator.id }] }],
        });
        const key = { serviceId: service.id, ministryId: sound.id };
        await addAssignment(context, key, { personId: person.id, positionId: operator.id });
        const published = await publishSchedule(context, key);
        const [{ id: assignmentId }] = published.positions[0].assignments;
        expect((await getChurchHome(context)).ministryAttention?.[0]?.notNotified ?? []).toEqual([]);
        vi.setSystemTime(new Date("2028-06-01T12:11:00Z"));
        await runDueNotifications();
        expect((await getChurchHome(context)).ministryAttention?.[0].notNotified).toMatchObject([
            { assignmentId, person: { personId: person.id, name: "Unreached", photo: null } },
        ]);
        // A previous failure stays known while a change to the same Assignment is waiting to be dispatched.
        await updateService(context, service.id, { startTime: "09:15" });
        expect((await getChurchHome(context)).ministryAttention?.[0]?.notNotified ?? []).toEqual([]);
        vi.setSystemTime(new Date("2028-06-01T12:22:00Z"));
        await runDueNotifications();
        expect((await getChurchHome(context)).ministryAttention?.[0].notNotified).toMatchObject([{ assignmentId }]);
        await db.service.update({
            where: { id: service.id },
            data: { endsAt: null, timeRulesWrittenAt: new Date() },
        });
        expect((await getChurchHome(context)).ministryAttention).toEqual([]);
        vi.setSystemTime(new Date("2028-06-01T12:23:00Z"));
        await db.service.update({
            where: { id: service.id },
            data: { endsAt: service.endsAt, timeRulesWrittenAt: new Date() },
        });
        await updatePerson(context, person.id, { email: "unreached@example.com" });
        await resendAssignmentNotification(context, key, assignmentId);
        expect((await getChurchHome(context)).ministryAttention?.[0]?.notNotified ?? []).toEqual([]);
    });

    it("reports live overlaps on unresolved Draft positions without exposing the other Position", async () => {
        vi.setSystemTime(new Date("2028-06-01T12:00:00Z"));
        const { church, adminCtx, sound, operator, projection } = await setupActiveChurch();
        const member = await addMember(adminCtx, church, sound.id, "Roster member");
        const create = (name: string, startTime: string, endTime: string, positionId: string) =>
            createService(adminCtx, {
                name,
                localDate: "2028-06-04",
                startTime,
                endTime,
                endsNextDay: false,
                ministries: [{ ministryId: sound.id, positions: [{ positionId }] }],
            });
        const first = await create("Draft", "09:00", "10:00", operator.id);
        const other = await create("Published", "09:30", "10:30", projection.id);
        const draft = { serviceId: first.id, ministryId: sound.id };
        const published = { serviceId: other.id, ministryId: sound.id };
        await addAssignment(adminCtx, draft, { personId: member.login.personId, positionId: operator.id });
        await addAssignment(adminCtx, published, { personId: member.login.personId, positionId: projection.id });
        const roster = await publishSchedule(adminCtx, published);
        const [{ id: otherAssignment }] = roster.positions[0].assignments;
        await updateService(adminCtx, first.id, { ministries: [{ ministryId: sound.id, positions: [{ positionId: projection.id }] }] });
        const [group] = (await getChurchHome(adminCtx)).ministryAttention!;
        expect(group.missingOrDraftSchedules).toMatchObject([{ publishBlockers: ["unresolvedAssignments"] }]);
        expect(group.conflicts).toMatchObject([
            {
                scheduleStatus: "draft",
                positionId: operator.id,
                positionName: "Operator",
                conflicts: [{ kind: "assigned", assignmentId: otherAssignment, serviceId: other.id }],
            },
            { scheduleStatus: "published", positionId: projection.id, conflicts: [{ kind: "assigned", serviceId: first.id }] },
        ]);
        expect(group.conflicts[0].conflicts[0]).not.toHaveProperty("positionId");
        expect(group.conflicts[0].conflicts[0]).not.toHaveProperty("positionName");
        await db.link.update({ where: { id: member.link.id }, data: { consentState: "pending" } });
        expect((await getChurchHome(adminCtx)).ministryAttention?.[0].awaitingConsent).toMatchObject([
            { scheduleStatus: "draft", positionName: "Operator" },
            { scheduleStatus: "published", positionName: "Projection" },
        ]);
    });
});

describe("Church Home section by section", () => {
    afterEach(() => vi.useRealTimers());

    const NOW = new Date("2028-06-01T12:00:00Z");

    /** Alice offers Bob a Handover of her Assignment on June 2, 09:00. */
    async function churchWithHandover() {
        vi.setSystemTime(NOW);
        const { church, adminCtx, sound, operator } = await setupActiveChurch();
        const alice = await addMember(adminCtx, church, sound.id, "Alice");
        const bob = await addMember(adminCtx, church, sound.id, "Bob");
        const service = await createService(adminCtx, {
            name: "First Worship",
            localDate: "2028-06-02",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: operator.id, coverageOverride: 1 }] }],
        });
        const key = { serviceId: service.id, ministryId: sound.id };
        await addAssignment(adminCtx, key, { personId: alice.login.personId, positionId: operator.id });
        const published = await publishSchedule(adminCtx, key);
        const swap = await createSwap(alice.ctx, {
            kind: "handover",
            requesterAssignmentId: published.positions[0]!.assignments[0]!.id,
            requesterSchedulePublishedAt: published.publishedAt!.toISOString(),
            recipientPersonId: bob.login.personId,
            reason: null,
        });
        return { church, adminCtx, alice, bob, service, sound, swap };
    }

    it("answers each section alone as in the whole Home, and only the sections the reader has", async () => {
        const { church, adminCtx, bob, service, sound, swap } = await churchWithHandover();
        const visitor = await resolveChurchContext((await instanceAdministrator()).actor, { id: church.id });

        const read = async (context: typeof adminCtx) => {
            const home = await prepareChurchHome(context);
            return {
                personal: await readPersonalSection(home),
                nextService: await readNextService(home),
                churchAttention: await readChurchAttention(home),
                ministryAttention: await readMinistryAttention(home),
            };
        };
        const ofBob = await read(bob.ctx);
        expect(ofBob).toMatchObject({
            personal: { receivedSwaps: { total: 1, items: [{ id: swap.id }] }, assignments: { total: 0 } },
            nextService: { service: { id: service.id } },
            churchAttention: null,
            ministryAttention: null,
        });
        const ofAdministrator = await read(adminCtx);
        expect(ofAdministrator).toMatchObject({
            personal: { receivedSwaps: { total: 0 } },
            churchAttention: { privacySetupNeeded: false, leaderlessMinistries: { items: [{ id: sound.id }] } },
            ministryAttention: [{ ministry: { id: sound.id }, pendingFollowUp: [{ service: { id: service.id } }] }],
        });
        const ofVisitor = await read(visitor);
        expect(ofVisitor).toMatchObject({ personal: null, nextService: { service: { id: service.id } }, churchAttention: null });

        for (const [context, sections] of [
            [bob.ctx, ofBob],
            [adminCtx, ofAdministrator],
            [visitor, ofVisitor],
        ] as const) {
            expect(await getChurchHome(context)).toEqual(sections);
            const { personal, churchAttention, ministryAttention } = homeSectionsOf(context);
            expect([personal, churchAttention, ministryAttention]).toEqual([
                sections.personal !== null,
                sections.churchAttention !== null,
                sections.ministryAttention !== null,
            ]);
        }
    });

    it("never shows as pending a Swap that expired since the last visit: the preparation has written before any section reads", async () => {
        const { alice, bob, service } = await churchWithHandover();
        expect((await readPersonalSection(await prepareChurchHome(bob.ctx)))?.receivedSwaps.total).toBe(1);

        vi.setSystemTime(new Date("2028-06-02T09:30:00Z"));
        const [received, sent] = await Promise.all(
            [bob.ctx, alice.ctx].map(async (ctx) => readPersonalSection(await prepareChurchHome(ctx))),
        );
        expect(received?.receivedSwaps).toEqual({ items: [], total: 0, hasMore: false });
        expect(sent?.sentSwaps).toEqual({ items: [], total: 0, hasMore: false });
        expect((await readNextService(await prepareChurchHome(bob.ctx)))?.service).toMatchObject({ id: service.id, hasStarted: true });
    });
});
