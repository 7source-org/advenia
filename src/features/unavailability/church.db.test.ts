import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveChurchContext } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { listPersonsQuery } from "@/features/persons/schemas";
import { getPerson, listPersons, personsForWebhook, updatePerson } from "@/features/persons/service";
import { addAssignment } from "@/features/schedules/service";
import { createService } from "@/features/services/service";
import { implicitPositionId } from "@/features/services/plan";
import { db } from "@/lib/db";
import {
    administeredChurch,
    instanceAdministrator,
    linkLogin,
    createChurchRow,
    personWithoutLogin,
    regularLogin,
} from "@/test/db/factories";
import { createUnavailabilitySchema, updateUnavailabilitySchema } from "./schemas";
import {
    createChurchUnavailability,
    createMyUnavailability,
    deleteChurchUnavailability,
    deleteMyUnavailability,
    listChurchUnavailabilities,
    listMyUnavailabilities,
    readConflictUnavailabilities,
    updateChurchUnavailability,
    updateMyUnavailability,
} from "./service";

// A Church's Unavailabilities: recorded from the Person dialog, holding only in that Church.

const t = ((key: string) => key) as never;
const input = (value: Record<string, unknown>) => createUnavailabilitySchema(t).parse(value);
const changes = (value: Record<string, unknown>) => updateUnavailabilitySchema(t).parse(value);
const page = { page: 1, pageSize: 20 };

beforeEach(() => vi.setSystemTime(new Date("2028-11-08T12:00:00Z")));
afterEach(() => vi.useRealTimers());

/** A Church with Sound (led by `soundLeader`, where Pat and Lee serve) and Music (led by `musicLeader`), and a member. */
async function fixtures() {
    const { church, context } = await administeredChurch();
    const sound = await createMinistry(context, { name: "Sound", description: null, icon: "audio-lines", color: "blue" });
    const music = await createMinistry(context, { name: "Music", description: null, icon: "music", color: "green" });
    const login = async (name: string) => {
        const user = await regularLogin({ name });
        await linkLogin(user.login, church);
        return user;
    };
    const [soundLeader, musicLeader, member, lee] = await Promise.all([
        login("Sam Sound"),
        login("Mia Music"),
        login("Max Member"),
        login("Lee Login"),
    ]);
    await nameMinistryLeader(context, sound.id, { personId: soundLeader.login.personId });
    await nameMinistryLeader(context, music.id, { personId: musicLeader.login.personId });
    const pat = await personWithoutLogin(church, { name: "Pat NoLogin" });
    await addMinistryPerson(context, sound.id, { personId: pat.person.id });
    await addMinistryPerson(context, sound.id, { personId: lee.login.personId });
    const contextOf = (actor: Parameters<typeof resolveChurchContext>[0]) => resolveChurchContext(actor, { id: church.id });
    return {
        church,
        context,
        sound,
        music,
        pat,
        lee,
        soundLeader: await contextOf(soundLeader.actor),
        musicLeader: await contextOf(musicLeader.actor),
        member: await contextOf(member.actor),
        instance: await contextOf((await instanceAdministrator()).actor),
    };
}

describe("Recording an Unavailability for someone", () => {
    it("lets a Church administrator record one for a person without a login, read with its reason by who may see it", async () => {
        const { church, context, pat, soundLeader, musicLeader, member, instance } = await fixtures();

        const recorded = await createChurchUnavailability(
            context,
            pat.person.id,
            input({ kind: "dates", startDate: "2028-11-12", reason: "Surgery" }),
        );

        expect(recorded).toMatchObject({
            scope: "church",
            church: { id: church.id, name: church.name },
            startDate: "2028-11-12",
            reason: "Surgery",
            editable: true,
        });
        expect((await listChurchUnavailabilities(soundLeader, pat.person.id, page)).data).toEqual([{ ...recorded }]);
        // The Instance administrator sees the period, never the reason, and changes nothing
        const [forInstance] = (await listChurchUnavailabilities(instance, pat.person.id, page)).data;
        expect(forInstance).toMatchObject({ id: recorded.id, startDate: "2028-11-12", editable: false });
        expect(forInstance).not.toHaveProperty("reason");
        // A leader of an unrelated Ministry and a member see nothing
        await expect(listChurchUnavailabilities(musicLeader, pat.person.id, page)).rejects.toMatchObject({ status: 403 });
        await expect(listChurchUnavailabilities(member, pat.person.id, page)).rejects.toMatchObject({ status: 403 });
    });
});

describe("Who records and edits a Church's", () => {
    it("lets the leader of the person's Ministry record, edit and delete it, and refuses leaders of other Ministries and members", async () => {
        const { pat, soundLeader, musicLeader, member, instance } = await fixtures();

        const recorded = await createChurchUnavailability(
            soundLeader,
            pat.person.id,
            input({ kind: "weekly", weekday: 3, reason: "Night shift" }),
        );
        const edited = await updateChurchUnavailability(
            soundLeader,
            pat.person.id,
            recorded.id,
            changes({ endDate: "2028-12-31" }),
            recorded.updatedAt,
        );
        expect(edited).toMatchObject({ kind: "weekly", weekday: 3, endDate: "2028-12-31", reason: "Night shift", editable: true });
        await expect(
            updateChurchUnavailability(soundLeader, pat.person.id, recorded.id, changes({ reason: null }), recorded.updatedAt),
        ).rejects.toMatchObject({
            status: 412,
        });

        for (const reader of [musicLeader, member]) {
            await expect(createChurchUnavailability(reader, pat.person.id, input({ kind: "weekly", weekday: 1 }))).rejects.toMatchObject({
                status: 403,
            });
            await expect(deleteChurchUnavailability(reader, pat.person.id, recorded.id)).rejects.toMatchObject({ status: 403 });
        }
        await expect(createChurchUnavailability(instance, pat.person.id, input({ kind: "weekly", weekday: 1 }))).rejects.toMatchObject({
            status: 403,
        });

        await deleteChurchUnavailability(soundLeader, pat.person.id, recorded.id, edited.updatedAt);
        expect((await listChurchUnavailabilities(soundLeader, pat.person.id, page)).data).toEqual([]);
    });

    it("lets a leader whose Schedule assigns someone read theirs, without recording", async () => {
        const { context, pat, musicLeader, music } = await fixtures();
        const positionId = implicitPositionId(music.id);
        const service = await createService(context, {
            name: "Worship",
            localDate: "2028-11-12",
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [{ ministryId: music.id, positions: [{ positionId }] }],
        });
        await addAssignment(context, { serviceId: service.id, ministryId: music.id }, { personId: pat.person.id, positionId });
        const recorded = await createChurchUnavailability(
            context,
            pat.person.id,
            input({ kind: "dates", startDate: "2028-11-12", reason: "Trip" }),
        );

        expect((await listChurchUnavailabilities(musicLeader, pat.person.id, page)).data).toEqual([{ ...recorded, editable: false }]);
        await expect(createChurchUnavailability(musicLeader, pat.person.id, input({ kind: "weekly", weekday: 1 }))).rejects.toMatchObject({
            status: 403,
        });
    });

    it("lists the person's own read-only beside the Church's, and only while their Link there is active", async () => {
        const { church, context, lee, soundLeader } = await fixtures();
        const { affectedAssignments: _, ...own } = await createMyUnavailability(
            lee.actor,
            input({ kind: "dates", startDate: "2028-11-20", reason: "Wedding" }),
        );
        const recorded = await createChurchUnavailability(
            soundLeader,
            lee.login.personId,
            input({ kind: "dates", startDate: "2028-11-10" }),
        );

        expect((await listChurchUnavailabilities(soundLeader, lee.login.personId, page)).data).toEqual([
            { ...recorded, editable: true },
            { ...own, editable: false },
        ]);
        await expect(updateChurchUnavailability(context, lee.login.personId, own.id, changes({ reason: null }))).rejects.toMatchObject({
            status: 403,
            code: "UNAVAILABILITY_PERSON_OWNED",
        });
        await expect(deleteChurchUnavailability(context, lee.login.personId, own.id)).rejects.toMatchObject({
            code: "UNAVAILABILITY_PERSON_OWNED",
        });

        // The person sees both, each with where it holds, and edits the Church's too
        const mine = (await listMyUnavailabilities(lee.actor, page)).data;
        expect(mine).toEqual([
            { ...recorded, editable: true },
            { ...own, editable: true },
        ]);
        expect(mine[0]).toMatchObject({ scope: "church", church: { id: church.id, name: church.name } });
        const changed = await updateMyUnavailability(lee.actor, recorded.id, changes({ reason: "Told the leader" }));
        expect(changed).toMatchObject({ scope: "church", reason: "Told the leader" });
        await deleteMyUnavailability(lee.actor, recorded.id);
        expect((await listChurchUnavailabilities(soundLeader, lee.login.personId, page)).data).toEqual([{ ...own, editable: false }]);
    });

    it("holds one person's own in each Church where their Link is active, and a Church's only in that Church", async () => {
        const { church, context, lee } = await fixtures();
        const other = await administeredChurch();
        await linkLogin(lee.login, other.church);
        const own = await createMyUnavailability(lee.actor, input({ kind: "weekly", weekday: 6 }));
        const here = await createChurchUnavailability(context, lee.login.personId, input({ kind: "dates", startDate: "2028-11-10" }));

        expect((await listChurchUnavailabilities(other.context, lee.login.personId, page)).data.map(({ id }) => id)).toEqual([own.id]);
        expect((await listChurchUnavailabilities(context, lee.login.personId, page)).data.map(({ id }) => id)).toEqual([own.id, here.id]);
        expect(church.id).not.toBe(other.church.id);
    });
});

describe("Consent and inactive Links", () => {
    it("records one for a Person awaiting Consent", async () => {
        const { context, pat } = await fixtures();
        await db.link.update({ where: { id: pat.link.id }, data: { consentState: "pending", consentSentAt: new Date() } });

        await expect(
            createChurchUnavailability(context, pat.person.id, input({ kind: "dates", startDate: "2028-11-10" })),
        ).resolves.toMatchObject({
            scope: "church",
        });
    });

    it("refuses writes on an inactive Link, where nothing applies, and holds again on reactivation", async () => {
        const { context, lee, soundLeader } = await fixtures();
        const own = await createMyUnavailability(lee.actor, input({ kind: "weekly", weekday: 6 }));
        const recorded = await createChurchUnavailability(context, lee.login.personId, input({ kind: "dates", startDate: "2028-11-10" }));

        await updatePerson(context, lee.login.personId, { active: false });

        await expect(createChurchUnavailability(context, lee.login.personId, input({ kind: "weekly", weekday: 1 }))).rejects.toMatchObject({
            status: 409,
            code: "PERSON_INACTIVE",
        });
        await expect(
            updateChurchUnavailability(soundLeader, lee.login.personId, recorded.id, changes({ reason: "x" })),
        ).rejects.toMatchObject({
            code: "PERSON_INACTIVE",
        });
        // Kept, read-only for the Church; it applies nowhere, nor does the person's own there
        expect((await listChurchUnavailabilities(context, lee.login.personId, page)).data).toEqual([{ ...recorded, editable: false }]);
        expect((await listMyUnavailabilities(lee.actor, page)).data.map(({ id }) => id)).toEqual([own.id]);
        await expect(updateMyUnavailability(lee.actor, recorded.id, changes({ reason: "x" }))).rejects.toMatchObject({ status: 404 });

        await updatePerson(context, lee.login.personId, { active: true });
        // The weekly one holds from today, before the Church's on the 10th
        expect((await listChurchUnavailabilities(context, lee.login.personId, page)).data.map(({ id }) => id)).toEqual([
            own.id,
            recorded.id,
        ]);
        expect((await listMyUnavailabilities(lee.actor, page)).data.map(({ id }) => id)).toEqual([own.id, recorded.id]);
    });

    it("answers 404 for a Person who isn't one of the Church's", async () => {
        const { context } = await fixtures();
        const elsewhere = await personWithoutLogin(await createChurchRow());
        await expect(listChurchUnavailabilities(context, elsewhere.person.id, page)).rejects.toMatchObject({
            status: 404,
            code: "PERSON_NOT_FOUND",
        });
    });
});

describe("Auditing a Church's", () => {
    it("audits in the Church with the Unavailability and Link ids and field names only", async () => {
        const { church, context, pat } = await fixtures();
        await db.auditLog.deleteMany();
        const recorded = await createChurchUnavailability(
            context,
            pat.person.id,
            input({ kind: "dates", startDate: "2028-11-10", reason: "Chemo" }),
        );
        await updateChurchUnavailability(context, pat.person.id, recorded.id, changes({ reason: "Treatment" }));
        await deleteChurchUnavailability(context, pat.person.id, recorded.id);

        const entries = await db.auditLog.findMany({
            select: { action: true, churchId: true, entityId: true, metadata: true },
            orderBy: { createdAt: "asc" },
        });
        expect(entries).toEqual([
            {
                action: "unavailability.create",
                churchId: church.id,
                entityId: recorded.id,
                metadata: { linkId: pat.link.id },
            },
            {
                action: "unavailability.update",
                churchId: church.id,
                entityId: recorded.id,
                metadata: { linkId: pat.link.id, fields: ["reason"] },
            },
            { action: "unavailability.delete", churchId: church.id, entityId: recorded.id, metadata: { linkId: pat.link.id } },
        ]);
    });
});

describe("The people list", () => {
    it("counts what holds for each person in the Church, for readers who may see it", async () => {
        const { context, lee, pat, soundLeader, musicLeader, instance } = await fixtures();
        await createMyUnavailability(lee.actor, input({ kind: "weekly", weekday: 6 }));
        await createChurchUnavailability(context, lee.login.personId, input({ kind: "dates", startDate: "2028-11-10" }));
        await createChurchUnavailability(context, pat.person.id, input({ kind: "dates", startDate: "2028-11-10" }));

        for (const reader of [context, soundLeader, instance]) {
            expect(await getPerson(reader, lee.login.personId)).toMatchObject({ unavailabilityCount: 2 });
            expect(await getPerson(reader, pat.person.id)).toMatchObject({ unavailabilityCount: 1 });
        }
        const listed = await listPersons(context, listPersonsQuery.parse({ search: "Pat" }));
        expect(listed.data).toMatchObject([{ id: pat.person.id, unavailabilityCount: 1 }]);
        // A leader of another Ministry doesn't see them, nor does a webhook payload carry them
        expect(await getPerson(musicLeader, pat.person.id)).not.toHaveProperty("unavailabilityCount");
        const [payload] = await personsForWebhook(pat.link.churchId, [pat.person.id]);
        expect(payload).not.toHaveProperty("unavailabilityCount");

        // On an inactive Link the person's own no longer count; the Church's is kept, as the tab lists it
        await updatePerson(context, lee.login.personId, { active: false });
        expect(await getPerson(context, lee.login.personId)).toMatchObject({ unavailabilityCount: 1 });
    });
});

describe("Reading the Unavailabilities behind Conflicts", () => {
    it("returns those the reader may see in this Church, by id, under the same rule, and leaves out the rest", async () => {
        const { church, context, pat, lee, soundLeader, musicLeader, member, instance } = await fixtures();
        const recorded = await createChurchUnavailability(
            context,
            pat.person.id,
            input({ kind: "dates", startDate: "2028-11-12", reason: "Surgery" }),
        );
        const own = await createMyUnavailability(lee.actor, input({ kind: "weekly", weekday: 3, reason: "Class" }));
        const { context: elsewhere } = await administeredChurch();
        const stranger = await personWithoutLogin(church, { name: "Sky Stranger" });
        const hidden = await createChurchUnavailability(context, stranger.person.id, input({ kind: "dates", startDate: "2028-11-12" }));
        const ids = [recorded.id, own.id, hidden.id];

        expect((await readConflictUnavailabilities(context, ids)).map(({ id, reason }) => [id, reason])).toEqual([
            [recorded.id, "Surgery"],
            [own.id, "Class"],
            [hidden.id, null],
        ]);
        // Sound's leader sees Pat's and Lee's (people of Sound), not the stranger's
        expect((await readConflictUnavailabilities(soundLeader, ids)).map(({ id, reason }) => [id, reason])).toEqual([
            [recorded.id, "Surgery"],
            [own.id, "Class"],
        ]);
        const forInstance = await readConflictUnavailabilities(instance, ids);
        expect(forInstance.map(({ id }) => id)).toEqual(ids);
        expect(forInstance.every((unavailability) => !("reason" in unavailability))).toBe(true);
        expect(await readConflictUnavailabilities(musicLeader, ids)).toEqual([]);
        await expect(readConflictUnavailabilities(member, ids)).rejects.toMatchObject({ status: 403 });
        expect(await readConflictUnavailabilities(elsewhere, ids)).toEqual([]);
    });
});
