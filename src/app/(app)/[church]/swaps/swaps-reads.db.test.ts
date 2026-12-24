import { afterEach, expect, it, vi } from "vitest";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry } from "@/features/ministries/service";
import { createPosition } from "@/features/positions/service";
import { addAssignment, publishSchedule } from "@/features/schedules/service";
import { createService } from "@/features/services/service";
import * as swaps from "@/features/swaps/service";
import { administeredChurch, linkLogin, outdateServiceHours, regularLogin } from "@test/db/factories";
import { readComposer } from "./composer-data";
import { readQueue } from "./queue-data";
import { readAddress, type ComposerAddress, type QueueAddress } from "./swaps-address";

// The real services, watched: which of them each screen reads
vi.mock("@/features/swaps/service", { spy: true });

afterEach(() => {
    vi.useRealTimers();
});

const queue = (search: Record<string, string> = {}) => readAddress(search) as QueueAddress;
const composer = (search: Record<string, string> = {}) => readAddress({ new: "1", ...search }) as ComposerAddress;

/** Alice serves on these dates and handed the first `requested` of them over to Carol; Dan is outside the requests. */
async function churchWithHandovers(dates: string[], requested: number) {
    const { church, context } = await administeredChurch();
    await updateChurch(context.actor, church.id, { requireConsent: false });
    const admin = await resolveChurchContext(context.actor, { id: church.id });
    const sound = await createMinistry(admin, { name: "Sound", icon: "audio-lines", description: null });
    const operator = await createPosition(admin, sound.id, { name: "Operator", defaultCoverage: 1 });
    const enter = async (name: string) => {
        const { login, actor } = await regularLogin({ name });
        await linkLogin(login, church);
        await addMinistryPerson(admin, sound.id, { personId: login.personId });
        return { personId: login.personId, context: await resolveChurchContext(actor, { id: church.id }) };
    };
    const alice = await enter("Alice");
    const carol = await enter("Carol");
    const dan = await enter("Dan");

    const assignmentIds: string[] = [];
    const swapIds: string[] = [];
    for (const [index, localDate] of dates.entries()) {
        const service = await createService(admin, {
            name: `Sabbath ${index + 1}`,
            localDate,
            startTime: "09:00",
            endTime: "11:00",
            endsNextDay: false,
            ministries: [{ ministryId: sound.id, positions: [{ positionId: operator.id }] }],
        });
        const key = { serviceId: service.id, ministryId: sound.id };
        await addAssignment(admin, key, { personId: alice.personId, positionId: operator.id });
        const schedule = await publishSchedule(admin, key);
        const assignmentId = schedule.positions.flatMap(({ assignments }) => assignments)[0]!.id;
        assignmentIds.push(assignmentId);
        if (index >= requested) continue;
        const swap = await swaps.createSwap(alice.context, {
            kind: "handover",
            requesterAssignmentId: assignmentId,
            requesterSchedulePublishedAt: schedule.publishedAt!.toISOString(),
            recipientPersonId: carol.personId,
            reason: `Reason ${index + 1}`,
        });
        swapIds.push(swap.id);
    }
    vi.clearAllMocks();
    return { church, admin, sound, alice, carol, dan, assignmentIds, swapIds };
}

it("reads the queue together while each read expires the Swaps that started and corrects the hours", async () => {
    const started = ["2028-06-03", "2028-06-10", "2028-06-17", "2028-06-24", "2028-07-01", "2028-07-08"];
    const f = await churchWithHandovers([...started, "2028-08-05", "2028-08-12"], 7);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2028-07-20T12:00:00Z"));
    await outdateServiceHours(f.church);

    // Both people open Swaps at once, twice each
    const address = queue({ request: f.swapIds[0]!, scope: "mine" });
    const pages = await Promise.all([f.alice, f.carol, f.alice, f.carol].map(({ context }) => readQueue(context, address)));
    for (const { list, selected } of pages) {
        expect(selected).toMatchObject({ id: f.swapIds[0], status: "void", voidReason: "serviceStarted" });
        expect(list.data.map(({ status }) => status)).toEqual(["pending", ...started.map(() => "void")]);
        expect(list.data.slice(1).every(({ voidReason }) => voidReason === "serviceStarted")).toBe(true);
    }
    expect(pages.map(({ canPropose }) => canPropose)).toEqual([true, false, true, false]);
});

it("starts the independent reads of the queue at once and leaves the composer's options alone", async () => {
    const f = await churchWithHandovers(["2028-06-03", "2028-06-10"], 1);
    const reading = readQueue(f.alice.context, queue({ request: f.swapIds[0]!, scope: "mine" }));
    expect(swaps.getSwap).toHaveBeenCalledOnce();
    expect(swaps.listSwaps).toHaveBeenCalledOnce();
    expect(swaps.listMyInitiableAssignments).toHaveBeenCalledOnce();
    await reading;
    expect(swaps.getSwapOptions).not.toHaveBeenCalled();
    expect(swaps.listSwapsOversightMinistries).not.toHaveBeenCalled();
});

it("opens the first request, or the one asked for, and says when that one may not be read", async () => {
    const f = await churchWithHandovers(["2028-06-03", "2028-06-10"], 2);
    expect(await readQueue(f.carol.context, queue())).toMatchObject({ selected: { id: f.swapIds[1] }, requested: false });
    expect(await readQueue(f.carol.context, queue({ request: f.swapIds[0]! }))).toMatchObject({ selected: { id: f.swapIds[0] } });
    expect(await readQueue(f.dan.context, queue({ request: f.swapIds[0]! }))).toMatchObject({
        selected: null,
        requested: true,
        list: { data: [] },
    });
});

it("opens the last page past the end, also when the answer just given emptied the page", async () => {
    // One more than a page holds
    const sabbaths = Array.from({ length: 21 }, (_, week) => new Date(Date.UTC(2028, 5, 3 + 7 * week)).toISOString().slice(0, 10));
    const f = await churchWithHandovers(sabbaths, 21);
    const [oldest] = f.swapIds;
    const last = { filters: { status: "pending", page: 2 }, list: { data: [{ id: oldest }], pagination: { page: 2, total: 21 } } };
    expect(await readQueue(f.carol.context, queue({ status: "pending", page: "99" }))).toMatchObject({ ...last, selected: { id: oldest } });

    const open = queue({ status: "pending", page: "2", request: oldest! });
    expect(await readQueue(f.carol.context, open)).toMatchObject(last);
    await swaps.refuseSwap(f.carol.context, oldest!);
    const answered = await readQueue(f.carol.context, open);
    expect(answered).toMatchObject({ filters: { status: "pending", page: 1 }, selected: { id: oldest, status: "refused" } });
    expect(answered.list.data.map(({ id }) => id)).toEqual(f.swapIds.slice(1).toReversed());

    // A list with nothing has one page
    expect(await readQueue(f.dan.context, queue({ page: "99" }))).toMatchObject({ filters: { page: 1 }, list: { data: [] } });
});

it("keeps the scope and the Ministry of the address within what the viewer may open", async () => {
    const f = await churchWithHandovers(["2028-06-03"], 1);
    const filters = async (context: typeof f.admin, search: Record<string, string>) => (await readQueue(context, queue(search))).filters;

    expect(await filters(f.dan.context, { scope: "church", ministryId: f.sound.id })).toMatchObject({
        scope: "mine",
        ministryId: undefined,
    });
    expect(await filters(f.admin, { scope: "church", ministryId: f.sound.id })).toMatchObject({ scope: "church", ministryId: f.sound.id });
    expect(await filters(f.admin, { scope: "church", ministryId: f.church.id })).toMatchObject({ scope: "church", ministryId: undefined });
    // A request between other people opens in the list it belongs to
    expect(await filters(f.admin, { request: f.swapIds[0]! })).toMatchObject({ scope: "church" });
    expect(await filters(f.admin, {})).toMatchObject({ scope: "mine" });
});

it("opens the composer with its first options, without reading the list", async () => {
    const f = await churchWithHandovers(["2028-06-03", "2028-06-10", "2028-06-17"], 1);
    const first = await readComposer(f.alice.context, composer());
    expect(first).toMatchObject({ kind: "swap", assignmentId: f.assignmentIds[1], options: { assignmentId: f.assignmentIds[1] } });
    expect(first.assignments.map(({ id }) => id)).toEqual(f.assignmentIds.slice(1));
    expect(first.options!.handoverRecipients.map(({ name }) => name)).toEqual(["Carol", "Dan"]);

    const chosen = await readComposer(f.alice.context, composer({ assignmentId: f.assignmentIds[2]!, kind: "handover" }));
    expect(chosen).toMatchObject({ kind: "handover", assignmentId: f.assignmentIds[2], options: { assignmentId: f.assignmentIds[2] } });
    expect(swaps.listSwaps).not.toHaveBeenCalled();
    expect(swaps.getSwap).not.toHaveBeenCalled();
});

it("reads no options of an Assignment that is not the person's own, and keeps what was asked", async () => {
    const f = await churchWithHandovers(["2028-06-03"], 0);
    expect(await readComposer(f.dan.context, composer({ assignmentId: f.assignmentIds[0]! }))).toMatchObject({
        assignmentId: f.assignmentIds[0],
        assignments: [],
        options: null,
    });
    expect(await readComposer(f.dan.context, composer({ targetAssignmentId: f.assignmentIds[0]! }))).toMatchObject({
        assignmentId: null,
        targetAssignmentId: f.assignmentIds[0],
        options: null,
    });
});
