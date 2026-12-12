import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { addMinistryPerson, createMinistry, deleteMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { myNotificationsQuery } from "@/features/notifications/schemas";
import { listMyNotifications } from "@/features/notifications/service";
import { registerPerson, sendInvitation } from "@/features/persons/service";
import { removePerson } from "@/features/privacy/service";
import { createPosition } from "@/features/positions/service";
import { implicitPositionId } from "@/features/services/plan";
import { createServiceSeries, pauseServiceSeries, updateServiceSeries } from "@/features/services/service";
import { createSwap } from "@/features/swaps/service";
import { openChurchExport, readRows } from "@/lib/church-export-format";
import { db } from "@/lib/db";
import { deleteFile, uploadFile, uploadStream } from "@/lib/storage";
import { queuedEmails } from "@test/db/emails";
import {
    actorFor,
    administeredChurch,
    apiKeyActorFor,
    createLogin,
    instanceAdministrator,
    linkLogin,
    personWithoutLogin,
    publishedService,
    queuedJobs,
    regularLogin,
    unavailabilityRow,
} from "@test/db/factories";
import { managedPerson, publishedNotice } from "@test/db/privacy";
import { storedFiles } from "@test/helpers/memory-storage";
import { churchExportContentsSchema, churchExportSchema, listChurchExportsQuery, listedChurchExportSchema } from "./schemas";
import {
    downloadChurchExport,
    endChurchExports,
    getChurchExport,
    getChurchExportContents,
    listChurchExports,
    requestChurchExport,
    runChurchExport,
} from "./service";

vi.mock("@/lib/storage", async () => {
    const memory = await import("@test/helpers/memory-storage");
    return { ...memory, uploadStream: vi.fn(memory.uploadStream), deleteFile: vi.fn(memory.deleteFile) };
});

const PASSWORD = "a password only I know";
const request = { acknowledged: true, password: PASSWORD };
const firstPage = listChurchExportsQuery.parse({});
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

afterEach(() => {
    vi.useRealTimers();
});

const refusal = (run: Promise<unknown>) =>
    run.then(
        () => "done",
        ({ status, code }: { status?: number; code?: string }) => `${status} ${code}`,
    );

type Context = Parameters<typeof requestChurchExport>[0];

/** Requests an export and runs the job it queued, as the worker does. */
async function exported(context: Context) {
    const { id } = await requestChurchExport(context, request);
    await runChurchExport({ exportId: id });
    return id;
}

/** The next upload has `change` happen once every part was read for the manifest and before they are written. */
function changeWhileStoring(change: () => Promise<unknown>) {
    vi.mocked(uploadStream).mockImplementationOnce(async ({ body, ...file }) => {
        const { uploadStream: store } = await import("@test/helpers/memory-storage");
        const reader = body.getReader();
        const header = await reader.read();
        await change();
        const rest = new ReadableStream<Uint8Array>({
            start: (controller) => controller.enqueue(header.value!),
            async pull(controller) {
                const { done, value } = await reader.read();
                if (done) controller.close();
                else controller.enqueue(value);
            },
        });
        return store({ ...file, body: rest });
    });
}

/** Downloads an export and opens it with its password: the rows of each entity and the bytes of each photo. */
async function opened(context: Context, id: string) {
    const file = await downloadChurchExport(context, id);
    const body = Readable.fromWeb(file.body as import("node:stream/web").ReadableStream) as AsyncIterable<Uint8Array>;
    const { manifest, parts } = await openChurchExport(body, { password: PASSWORD });
    const rows: Record<string, Record<string, unknown>[]> = {};
    const photos: Record<string, Buffer> = {};
    for await (const part of parts()) {
        if (part.entity) rows[part.entity] = await Array.fromAsync(readRows(part));
        else photos[part.name] = Buffer.concat(await Array.fromAsync(part.content));
    }
    return { manifest, rows, photos, fileName: file.fileName };
}

describe("who may export a Church", () => {
    it("is its Church administrators from a session: a leader, a person without a role and the Instance administrator find nothing", async () => {
        const { church, context } = await administeredChurch();
        const sound = await createMinistry(context, { name: "Sound", icon: "audio-lines", description: null });
        const leader = await regularLogin();
        await linkLogin(leader.login, church);
        await nameMinistryLeader(context, sound.id, { personId: leader.login.personId });
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const instance = await instanceAdministrator();
        const id = await exported(context);

        for (const { actor } of [leader, member, instance]) {
            const other = await resolveChurchContext(actor, { id: church.id });
            expect(await refusal(getChurchExportContents(other))).toBe("404 NOT_FOUND");
            expect(await refusal(requestChurchExport(other, request))).toBe("404 NOT_FOUND");
            expect(await refusal(getChurchExport(other, id))).toBe("404 NOT_FOUND");
            expect(await refusal(listChurchExports(other, firstPage))).toBe("404 NOT_FOUND");
            expect(await refusal(downloadChurchExport(other, id))).toBe("404 NOT_FOUND");
        }
    });

    it("is never an API key, whoever's it is and whatever it asks", async () => {
        const { church, context } = await administeredChurch();
        const id = await exported(context);
        const key = await resolveChurchContext(apiKeyActorFor({ id: context.actor.userId }), { id: church.id });

        for (const run of [
            getChurchExportContents(key),
            requestChurchExport(key, request),
            getChurchExport(key, id),
            listChurchExports(key, firstPage),
            downloadChurchExport(key, id),
        ]) {
            expect(await refusal(run)).toBe("403 SESSION_REQUIRED");
        }
    });

    it("is any of the Church's administrators for an export another requested, and none of another Church's", async () => {
        const { church, context } = await administeredChurch();
        const second = await regularLogin();
        await linkLogin(second.login, church, { churchAdministrator: true });
        const id = await exported(context);

        const colleague = await resolveChurchContext(second.actor, { id: church.id });
        expect((await getChurchExport(colleague, id)).status).toBe("ready");
        expect((await opened(colleague, id)).manifest.sourceChurch).toEqual({ id: church.id, name: church.name });

        const elsewhere = await administeredChurch();
        expect(await refusal(getChurchExport(elsewhere.context, id))).toBe("404 CHURCH_EXPORT_NOT_FOUND");
        expect(await refusal(downloadChurchExport(elsewhere.context, id))).toBe("404 CHURCH_EXPORT_NOT_FOUND");
    });
});

describe("requesting an export", () => {
    it("shows what is and is not exported in the person's language, else the Church's", async () => {
        const { context } = await administeredChurch({ defaultLanguage: "pt-BR" });
        const inPortuguese = churchExportContentsSchema.parse(await getChurchExportContents(context));
        expect(inPortuguese.warning).toContain("menores");
        expect(inPortuguese.exported.map(({ key }) => key)).toContain("auditLog");
        expect(inPortuguese.notExported.map(({ key }) => key)).toContain("logins");

        await db.user.update({ where: { id: context.actor.userId }, data: { locale: "en" } });
        expect((await getChurchExportContents(context)).acknowledgement).toBe("I have read and understood what is and is not exported");
    });

    it("needs the acknowledgement, which its audit entry records", async () => {
        const { context } = await administeredChurch();
        expect(await refusal(requestChurchExport(context, { acknowledged: false, password: PASSWORD }))).toBe(
            "400 CHURCH_EXPORT_NOT_ACKNOWLEDGED",
        );
        expect(await queuedJobs("church-transfer.export")).toEqual([]);

        const { id, status } = await requestChurchExport(context, request);

        expect(status).toBe("queued");
        const { data } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "church.export.requested" }));
        expect(data).toMatchObject([
            { entity: "churchExport", entityId: id, user: { id: context.actor.userId }, metadata: { acknowledged: true } },
        ]);
    });

    it("keeps the password nowhere: not in the job, the row, nor the audit log", async () => {
        const { context } = await administeredChurch();
        const { id } = await requestChurchExport(context, request);

        expect(await queuedJobs("church-transfer.export")).toEqual([{ exportId: id }]);
        const stored = [await db.churchExport.findMany(), await db.auditLog.findMany()];
        const text = JSON.stringify(stored, (_key, value: unknown) => (typeof value === "bigint" ? Number(value) : value));
        expect(text).not.toContain(PASSWORD);
        expect(text).not.toContain(Buffer.from(PASSWORD).toString("base64"));
    });

    it("is one at a time per Church: the second is refused, naming the first, until that one ends", async () => {
        const { context } = await administeredChurch();
        const another = await administeredChurch();

        const results = await Promise.allSettled([requestChurchExport(context, request), requestChurchExport(context, request)]);

        const first = results.find((result) => result.status === "fulfilled")!.value;
        const { reason } = results.find((result) => result.status === "rejected")!;
        expect(reason).toMatchObject({ status: 409, code: "CHURCH_EXPORT_IN_PROGRESS", details: { exportId: first.id } });
        expect((await requestChurchExport(another.context, request)).status).toBe("queued");

        await runChurchExport({ exportId: first.id });
        expect((await requestChurchExport(context, request)).status).toBe("queued");
    });
});

describe("the job", () => {
    it("makes the file ready for seven days and tells its requester alone, in the app and by e-mail", async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2028-06-01T02:00:00Z") });
        const { church, context } = await administeredChurch({ name: "Central", slug: "central", defaultLanguage: "en" });
        const second = await regularLogin();
        await linkLogin(second.login, church, { churchAdministrator: true });

        const id = await exported(context);

        const ready = churchExportSchema.parse(await getChurchExport(context, id));
        expect(ready).toMatchObject({
            status: "ready",
            failureCode: null,
            readyAt: new Date("2028-06-01T02:00:00Z"),
            expiresAt: new Date("2028-06-08T02:00:00Z"),
        });
        expect(ready.size).toBe(storedFiles.get(`church-exports/${id}`)!.body.byteLength);
        // The Church's own day, still May 31 in São Paulo
        expect((await opened(context, id)).fileName).toBe("central-2028-05-31.advenia");

        const mine = await listMyNotifications(context.actor, myNotificationsQuery.parse({}));
        expect(mine.data).toMatchObject([{ kind: "churchExportReady", churchExport: { id, expiresAt: "2028-06-08T02:00:00.000Z" } }]);
        expect((await listMyNotifications(second.actor, myNotificationsQuery.parse({}))).data).toEqual([]);
        expect(await queuedEmails()).toMatchObject([
            {
                template: "church-export-ready",
                props: { church: "Central", url: `http://localhost:3000/central/settings?tab=export&export=${id}` },
            },
        ]);
    });

    it("tells no one once the requester administers the Church no more", async () => {
        const { church, context } = await administeredChurch();
        const { id } = await requestChurchExport(context, request);
        await db.link.updateMany({ where: { churchId: church.id }, data: { churchAdministrator: false } });

        await runChurchExport({ exportId: id });

        expect(await db.churchExport.findUnique({ where: { id }, select: { status: true } })).toEqual({ status: "ready" });
        expect(await queuedEmails()).toEqual([]);
        expect((await listMyNotifications(context.actor, myNotificationsQuery.parse({}))).data).toEqual([]);
    });

    it("clears the file's key when it ends, and runs no second time", async () => {
        const { context } = await administeredChurch();
        const { id } = await requestChurchExport(context, request);
        const keyOf = async () => (await db.churchExport.findUniqueOrThrow({ where: { id }, select: { sealedKey: true } })).sealedKey;
        expect(await keyOf()).toEqual(expect.any(String));

        await runChurchExport({ exportId: id });
        expect(await keyOf()).toBeNull();

        const before = await getChurchExport(context, id);
        await runChurchExport({ exportId: id });
        expect(await getChurchExport(context, id)).toEqual(before);
    });

    it("fails with its reason, keeping neither key nor partial file, and lets another request follow", async () => {
        const { context } = await administeredChurch();
        const { id } = await requestChurchExport(context, request);
        vi.mocked(uploadStream).mockImplementationOnce(async ({ key }) => {
            await uploadFile({ key, body: Buffer.from("partial"), contentType: "application/octet-stream" });
            throw new Error("storage went away");
        });

        await runChurchExport({ exportId: id });

        expect(await getChurchExport(context, id)).toMatchObject({ status: "failed", failureCode: "CHURCH_EXPORT_FAILED", size: null });
        expect(storedFiles.has(`church-exports/${id}`)).toBe(false);
        expect(await db.churchExport.findUnique({ where: { id }, select: { sealedKey: true } })).toEqual({ sealedKey: null });
        expect(await queuedEmails()).toEqual([]);
        expect(await refusal(downloadChurchExport(context, id))).toBe("409 CHURCH_EXPORT_NOT_READY");
        expect(await exported(context)).not.toBe(id);
    });

    it("starts over when an earlier run died midway", async () => {
        const { context } = await administeredChurch();
        const { id } = await requestChurchExport(context, request);
        await db.churchExport.update({ where: { id }, data: { status: "generating" } });

        await runChurchExport({ exportId: id });

        expect((await getChurchExport(context, id)).status).toBe("ready");
    });

    it("writes one instant of the Church: what changes while it is generated is not in the file", async () => {
        const { church, context } = await administeredChurch();
        const before = await personWithoutLogin(church, { name: "Before" });
        changeWhileStoring(async () => {
            await personWithoutLogin(church, { name: "Meanwhile" });
            await db.person.update({ where: { id: before.person.id }, data: { name: "Renamed" } });
        });

        const { rows } = await opened(context, await exported(context));

        const names = rows.persons!.map(({ name }) => name);
        expect(names).toContain("Before");
        expect(names).not.toContain("Renamed");
        expect(names).not.toContain("Meanwhile");
    });
});

describe("downloading an export", () => {
    it("is refused before it is ready and from its expiry on, and audits each download", async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2028-06-01T12:00:00Z") });
        const { context } = await administeredChurch();
        const { id } = await requestChurchExport(context, request);
        expect(await refusal(downloadChurchExport(context, id))).toBe("409 CHURCH_EXPORT_NOT_READY");
        await runChurchExport({ exportId: id });

        vi.setSystemTime(new Date("2028-06-08T11:59:59Z"));
        await downloadChurchExport(context, id);
        vi.setSystemTime(new Date("2028-06-08T12:00:00Z"));
        expect(await refusal(downloadChurchExport(context, id))).toBe("410 CHURCH_EXPORT_EXPIRED");
        expect((await getChurchExport(context, id)).status).toBe("expired");

        const { data } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action: "church.export.downloaded" }));
        expect(data).toMatchObject([{ entity: "churchExport", entityId: id, user: { id: context.actor.userId }, metadata: null }]);
    });
});

describe("the list of exports", () => {
    it("shows each of the Church's exports, newest first, with who requested it and who downloaded it and when", async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2028-06-01T12:00:00Z") });
        const { church, context } = await administeredChurch();
        const elsewhere = await administeredChurch();
        await exported(elsewhere.context);
        const second = await regularLogin({ name: "Bruna Reis" });
        await linkLogin(second.login, church, { churchAdministrator: true });
        const colleague = await resolveChurchContext(second.actor, { id: church.id });

        const first = await exported(context);
        vi.setSystemTime(new Date("2028-06-02T12:00:00Z"));
        await downloadChurchExport(context, first);
        vi.setSystemTime(new Date("2028-06-03T12:00:00Z"));
        await downloadChurchExport(colleague, first);
        const latest = await requestChurchExport(colleague, request);

        const { data, pagination } = await listChurchExports(context, firstPage);

        expect(pagination).toEqual({ page: 1, pageSize: 20, total: 2 });
        expect(data.map((item) => listedChurchExportSchema.parse(item))).toMatchObject([
            { id: latest.id, status: "queued", expiresAt: null, requestedBy: { id: second.login.id, name: "Bruna Reis" }, downloads: [] },
            {
                id: first,
                status: "ready",
                expiresAt: new Date("2028-06-08T12:00:00Z"),
                requestedBy: { id: context.actor.userId },
                downloads: [
                    { at: new Date("2028-06-03T12:00:00Z"), by: { id: second.login.id, name: "Bruna Reis" } },
                    { at: new Date("2028-06-02T12:00:00Z"), by: { id: context.actor.userId } },
                ],
            },
        ]);
        expect(JSON.stringify(data)).not.toContain("church-exports/");

        const page = await listChurchExports(context, listChurchExportsQuery.parse({ page: 2, pageSize: 1 }));
        expect(page.data.map(({ id }) => id)).toEqual([first]);
    });

    it("names no one who was removed from the Church since", async () => {
        const { church, context } = await administeredChurch();
        const second = await regularLogin({ name: "Bruna Reis" });
        await linkLogin(second.login, church, { churchAdministrator: true });
        const colleague = await resolveChurchContext(second.actor, { id: church.id });
        await downloadChurchExport(colleague, await exported(colleague));
        await removePerson(context, second.login.personId, { confirmation: "Bruna Reis" });

        const { data } = await listChurchExports(context, firstPage);

        const removed = { id: second.login.id, name: null, email: null };
        expect(data).toMatchObject([{ requestedBy: removed, downloads: [{ by: removed }] }]);
    });
});

describe("maintenance", () => {
    it("erases a file once its seven days are over, not before, and keeps the export listed as expired", async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2028-06-01T12:00:00Z") });
        const { context } = await administeredChurch();
        const id = await exported(context);

        vi.setSystemTime(new Date("2028-06-08T11:59:59Z"));
        expect(await endChurchExports()).toBe(0);
        expect(storedFiles.has(`church-exports/${id}`)).toBe(true);

        vi.setSystemTime(new Date("2028-06-08T12:00:00Z"));
        expect(await endChurchExports()).toBe(1);
        expect(storedFiles.has(`church-exports/${id}`)).toBe(false);
        expect(await db.churchExport.findUnique({ where: { id }, select: { status: true, fileKey: true } })).toEqual({
            status: "expired",
            fileKey: null,
        });
        expect((await listChurchExports(context, firstPage)).data).toMatchObject([{ id, status: "expired" }]);
        expect(await refusal(downloadChurchExport(context, id))).toBe("410 CHURCH_EXPORT_EXPIRED");
        expect(await endChurchExports()).toBe(0);
    });

    it("leaves for its next run a file the storage didn't erase, and still goes on with the others", async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2028-06-01T12:00:00Z") });
        const [one, two] = [await administeredChurch(), await administeredChurch()];
        const [kept, erased] = [await exported(one.context), await exported(two.context)];
        vi.setSystemTime(new Date("2028-06-09T12:00:00Z"));
        vi.mocked(deleteFile).mockRejectedValueOnce(new Error("storage went away"));

        expect(await endChurchExports()).toBe(1);
        expect([kept, erased].map((id) => storedFiles.has(`church-exports/${id}`))).toEqual([true, false]);
        expect(await endChurchExports()).toBe(1);
        expect(storedFiles.has(`church-exports/${kept}`)).toBe(false);
    });

    it.each(["queued", "generating"] as const)(
        "fails an export left %s by a job that died, clears its key and lets another follow",
        async (status) => {
            const start = new Date("2028-06-01T12:00:00Z");
            vi.useFakeTimers({ toFake: ["Date"], now: start });
            const { context } = await administeredChurch();
            const { id } = await requestChurchExport(context, request);
            await db.churchExport.update({ where: { id }, data: { status, updatedAt: start } });
            await uploadFile({ key: `church-exports/${id}`, body: Buffer.from("partial"), contentType: "application/octet-stream" });

            // Its job may still be working
            vi.setSystemTime(new Date("2028-06-01T12:59:00Z"));
            expect(await endChurchExports()).toBe(0);
            expect((await getChurchExport(context, id)).status).toBe(status);

            vi.setSystemTime(new Date("2028-06-01T14:01:00Z"));
            expect(await endChurchExports()).toBe(1);
            expect(await getChurchExport(context, id)).toMatchObject({ status: "failed", failureCode: "CHURCH_EXPORT_FAILED" });
            expect(await db.churchExport.findUnique({ where: { id }, select: { sealedKey: true } })).toEqual({ sealedKey: null });
            expect(storedFiles.has(`church-exports/${id}`)).toBe(false);
            // Its job, should it come back, finds nothing to do
            await runChurchExport({ exportId: id });
            expect((await getChurchExport(context, id)).status).toBe("failed");
            expect(await exported(context)).not.toBe(id);
        },
    );
});

describe("how often", () => {
    it("is three requests per hour for each Church administrator, refusals not counted", async () => {
        const { church, context } = await administeredChurch();
        const second = await regularLogin();
        await linkLogin(second.login, church, { churchAdministrator: true });

        await refusal(requestChurchExport(context, { ...request, acknowledged: false }));
        for (let time = 1; time <= 3; time++) {
            const { id } = await requestChurchExport(context, request);
            expect(await refusal(requestChurchExport(context, request))).toBe("409 CHURCH_EXPORT_IN_PROGRESS");
            await runChurchExport({ exportId: id });
        }

        expect(await refusal(requestChurchExport(context, request))).toBe("429 TOO_MANY_REQUESTS");
        const colleague = await resolveChurchContext(second.actor, { id: church.id });
        expect((await requestChurchExport(colleague, request)).status).toBe("queued");
    });
});

/**
 * A Church with one of everything an export takes and one of everything it leaves: a minor with a Guardian who
 * consented, an inactive Link, a pending Invitation, a person removed after serving and swapping, deleted rows, photos,
 * Unavailabilities of both owners, and the integrations, Notifications and links around them.
 */
async function fullChurch() {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2028-06-01T12:00:00Z") });
    const { church, context: created } = await administeredChurch({ name: "Central", defaultLanguage: "en" });
    await publishedNotice(created);
    const { person: minor } = await managedPerson(created, {
        name: "Lia Menor",
        birthDate: "2016-03-09",
        guardian: { name: "Rute Guardiã", email: "rute@example.com" },
        notes: "Alergia a amendoim",
    });
    await updateChurch(created.actor, church.id, { requireConsent: false });
    const context = await resolveChurchContext(created.actor, { id: church.id });

    const sound = await createMinistry(context, { name: "Sound", icon: "audio-lines", description: null });
    const extinct = await createMinistry(context, { name: "Extinct", icon: "music", description: null });
    await deleteMinistry(context, extinct.id);
    const music = await createMinistry(context, { name: "Music", icon: "music", description: null });

    await createPosition(context, music.id, { name: "Lead", defaultCoverage: 1 });

    const login = await createLogin({ name: "Otávio Login", email: "otavio@example.com" });
    await db.user.update({ where: { id: login.id }, data: { locale: "es-419", image: `/api/v1/users/${login.id}/avatar?v=1` } });
    await linkLogin(login, church);
    const leaving = await createLogin({ name: "Zélia Removida", email: "zelia@example.com" });
    await linkLogin(leaving, church);
    for (const { personId } of [login, leaving]) await addMinistryPerson(context, sound.id, { personId });

    await nameMinistryLeader(context, music.id, { personId: login.personId });

    const series = await createServiceSeries(context, {
        ...{ name: "Vigil", weekday: 6, startTime: "19:00", endTime: "20:00", endsNextDay: false },
        ministries: [{ ministryId: sound.id, positions: [{ positionId: implicitPositionId(sound.id) }] }],
    });
    await updateServiceSeries(context, series.id, { effectiveDate: "2028-08-05", name: "Late vigil" });
    await pauseServiceSeries(context, series.id, { pauseDate: "2028-10-01", resumeDate: "2028-11-01" });

    const invited = await registerPerson(context, { name: "Ivo Convidado", email: "ivo@example.com" });
    await sendInvitation(context, invited.id, { asChurchAdministrator: true });
    const photographed = await personWithoutLogin(church, { name: "Fábio Foto", active: false });
    const photoKey = `person-photos/${photographed.person.id}/1`;
    await db.person.update({ where: { id: photographed.person.id }, data: { photoKey } });
    await uploadFile({ key: photoKey, body: PNG, contentType: "image/png" });
    await uploadFile({ key: `avatars/${login.id}`, body: Buffer.concat([PNG, PNG]), contentType: "image/png" });
    const lost = await personWithoutLogin(church, { name: "Perdida" });
    await db.person.update({ where: { id: lost.person.id }, data: { photoKey: "person-photos/lost/1" } });

    const position = implicitPositionId(sound.id);
    const { assignmentOf } = await publishedService(context, {
        localDate: "2028-06-17",
        schedules: [
            {
                ministryId: sound.id,
                positions: [{ positionId: position, coverage: 2 }],
                assignments: [{ personId: leaving.personId, positionId: position }],
            },
        ],
    });
    const theirs = await resolveChurchContext(actorFor(leaving), { id: church.id });
    const assignment = assignmentOf(sound.id, leaving.personId);
    await createSwap(theirs, {
        kind: "handover",
        requesterAssignmentId: assignment.id,
        requesterSchedulePublishedAt: assignment.publishedAt,
        recipientPersonId: login.personId,
        reason: "Cirurgia marcada",
    });
    await removePerson(context, leaving.personId, { confirmation: "Zélia Removida" });

    const minorLink = await db.link.findFirstOrThrow({ where: { personId: minor.id } });
    await db.whatsAppAuthorization.create({
        data: { linkId: minorLink.id, recipient: "guardian", phone: "+5511955443322", grantedBy: "guardian", authorizedAt: new Date() },
    });
    await unavailabilityRow({ linkId: minorLink.id }, { startDate: "2028-07-01", reason: "Recorded by the Church" });
    await unavailabilityRow({ personId: login.personId }, { startDate: "2028-07-02", reason: "Their own reason" });
    await db.webhookEndpoint.create({
        data: { churchId: church.id, url: "https://example.com/hook", events: [], secret: "whsec_integration" },
    });
    return { church, context, sound, extinct, login, leaving, invited, photographed, minor, lost };
}

describe("what the file holds", () => {
    it("every row of the Church, deleted ones too, as the Church sees its people", async () => {
        const f = await fullChurch();
        const { manifest, rows, photos } = await opened(f.context, await exported(f.context));
        const row = (entity: string, id: string) => rows[entity]!.find((entry) => entry.id === id);
        const linkOf = (personId: string) => rows.links!.find((link) => link.personId === personId);

        expect(manifest.sourceChurch).toEqual({ id: f.church.id, name: "Central" });
        expect(rows.church).toMatchObject([{ name: "Central", slug: f.church.slug, requireConsent: false, reminderDays: [7, 1] }]);
        expect(manifest.counts).toEqual(Object.fromEntries(Object.entries(rows).map(([entity, { length }]) => [entity, length])));

        expect(row("persons", f.login.personId)).toMatchObject({
            ...{ name: "Otávio Login", email: "otavio@example.com", language: "es-419" },
            ...{ hadLogin: true, hadInvitation: false },
        });
        expect(row("persons", f.invited.id)).toMatchObject({ name: "Ivo Convidado", hadLogin: false, hadInvitation: true });
        expect(linkOf(f.invited.id)).toMatchObject({ active: true, churchAdministrator: false });
        expect(linkOf(f.photographed.person.id)).toMatchObject({ active: false, deactivationCause: "administrator" });
        expect(row("persons", f.minor.id)).toMatchObject({ birthDate: "2016-03-09T00:00:00.000Z" });
        expect(linkOf(f.minor.id)).toMatchObject({
            ...{ guardianName: "Rute Guardiã", notes: "Alergia a amendoim" },
            ...{ consentState: "given", consentVersion: 1, consentGivenBy: "guardian", consentRecipient: "rute@example.com" },
        });

        expect(rows.invitations).toMatchObject([
            { personId: f.invited.id, asChurchAdministrator: true, sentAt: "2028-06-01T12:00:00.000Z", declinedAt: null },
        ]);
        expect(row("ministries", f.extinct.id)).toMatchObject({ name: "Extinct", deletedAt: "2028-06-01T12:00:00.000Z" });
        expect(rows.whatsAppAuthorizations).toMatchObject([{ phone: "+5511955443322", recipient: "guardian" }]);
        expect(rows.unavailabilities).toMatchObject([{ reason: "Recorded by the Church" }]);
        expect(rows.privacyNoticeVersions).toMatchObject([{ number: 1 }]);
        expect(rows.privacyNoticeDraft).toHaveLength(1);
        expect(rows.auditLog!.map(({ action }) => action)).toContain("church.export.requested");
        expect(photos).toEqual({
            [`photos/${f.photographed.person.id}`]: Buffer.from(PNG),
            [`photos/${f.login.personId}`]: Buffer.concat([PNG, PNG]),
        });
    });

    it("marks as invited only whoever's Invitation is still pending", async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2028-06-01T12:00:00Z") });
        const { context } = await administeredChurch();
        const invite = async (name: string) => {
            const person = await registerPerson(context, { name, email: `${name.toLowerCase()}@example.com` });
            await sendInvitation(context, person.id, { asChurchAdministrator: false });
            return person.id;
        };
        const ids = { pending: await invite("Pendente"), declined: await invite("Recusou"), expired: await invite("Expirou") };
        await db.invitation.updateMany({ where: { personId: ids.declined }, data: { declinedAt: new Date() } });
        await db.invitation.updateMany({ where: { personId: ids.expired }, data: { expiresAt: new Date() } });

        const { rows } = await opened(context, await exported(context));

        const invited = rows.persons!.filter(({ hadInvitation }) => hadInvitation).map(({ id }) => id);
        expect(invited).toEqual([ids.pending]);
        // What became of each Invitation goes all the same
        expect(rows.invitations!.map(({ personId }) => personId).toSorted()).toEqual(Object.values(ids).toSorted());
    });

    it("removed people only as Assignments and Swaps of no one", async () => {
        const f = await fullChurch();
        const { rows } = await opened(f.context, await exported(f.context));

        expect(rows.assignments).toMatchObject([{ linkId: null }]);
        expect(rows.swapRequests).toMatchObject([{ requesterLinkId: null, reason: null }]);
        for (const trace of ["Zélia", "zelia@example.com", "Cirurgia"]) expect(JSON.stringify(rows)).not.toContain(trace);
        // The audit log goes as stored, and is anonymous there already: the id in its entries names no one any more
        const { auditLog: _auditLog, ...others } = rows;
        expect(JSON.stringify(others)).not.toContain(f.leaving.personId);
    });

    it("no login, token, integration, Notification, nor what is the person's own", async () => {
        const f = await fullChurch();
        const { rows } = await opened(f.context, await exported(f.context));

        // The audit log and the publications name who acted by login id, as the Church's history has it
        const { auditLog: _auditLog, ...others } = rows;
        const text = JSON.stringify({ ...others, schedules: [], privacyNoticeVersions: [] });
        expect(text).not.toContain(f.login.id);
        expect(text).not.toContain(f.context.actor.userId);
        const links = await db.link.findMany({ where: { churchId: f.church.id } });
        const secrets = [
            ...links.flatMap(({ consentNonce, consentManageNonce }) => [consentNonce, consentManageNonce]),
            ...(await db.invitation.findMany()).map(({ tokenHash }) => tokenHash),
            ...["whsec_integration", "https://example.com/hook", "Their own reason", "/avatar?"],
        ].filter((secret) => secret !== null);
        expect(secrets.length).toBeGreaterThan(5);
        const all = JSON.stringify(rows);
        for (const secret of secrets) expect(all).not.toContain(secret);
    });

    it("leaves the rest of the Church as it was", async () => {
        const f = await fullChurch();
        const state = async () => ({
            church: await db.church.findUnique({ where: { id: f.church.id } }),
            links: await db.link.findMany({ orderBy: { id: "asc" } }),
            persons: await db.person.findMany({ orderBy: { id: "asc" } }),
            invitations: await db.invitation.findMany(),
        });
        const before = await state();
        await exported(f.context);
        expect(await state()).toEqual(before);
    });

    async function exportedWhile(context: Context, change: () => Promise<unknown>, times: number) {
        for (let time = 0; time < times; time++) changeWhileStoring(change);
        return exported(context);
    }

    it("starts over from a new instant when someone changes or removes their photo meanwhile", async () => {
        const f = await fullChurch();
        const key = `avatars/${f.login.id}`;
        const replaced = await exportedWhile(f.context, () => uploadFile({ key, body: PNG, contentType: "image/png" }), 1);
        expect((await opened(f.context, replaced)).photos[`photos/${f.login.personId}`]).toEqual(Buffer.from(PNG));

        const removed = await exportedWhile(f.context, () => deleteFile(key), 1);
        expect(Object.keys((await opened(f.context, removed)).photos)).toEqual([`photos/${f.photographed.person.id}`]);
    });

    it("fails when a photo keeps changing every time it starts over", async () => {
        const f = await fullChurch();
        let version = 0;
        const change = () =>
            uploadFile({ key: `avatars/${f.login.id}`, body: Buffer.concat([PNG, Buffer.from([version++])]), contentType: "image/png" });
        const id = await exportedWhile(f.context, change, 3);
        expect(version).toBe(3);
        expect(await getChurchExport(f.context, id)).toMatchObject({ status: "failed", failureCode: "CHURCH_EXPORT_FAILED" });
        expect(storedFiles.has(`church-exports/${id}`)).toBe(false);
    });

    it("every column of the database, unless it is listed here as left out", async () => {
        const f = await fullChurch();
        const { rows } = await opened(f.context, await exported(f.context));
        /** Entity → its table, and the columns that stay behind: where the row belongs, internals, login data. */
        const exportedTables: Record<string, [table: string, leftOut: string[]]> = {
            church: ["church", ["active", "whatsappProvider", "evolutionConnected", "whatsappIncidentAt", "deletedAt"]],
            persons: ["person", ["userId", "photoKey"]],
            links: [
                "link",
                [
                    ...["churchId", "consentNonce", "consentManageNonce", "consentBatchId", "lastUsedAt", "retentionWarnedAt"],
                    ...["retentionWarningId", "retentionWarningQueuedAt", "retentionWarningRecipients", "retentionWarningPending"],
                ],
            ],
            whatsAppAuthorizations: ["whatsAppAuthorization", []],
            ministries: ["ministry", ["churchId"]],
            ministryLeaders: ["ministryLeader", []],
            ministryPeople: ["ministryPerson", []],
            positions: ["position", []],
            serviceSeries: ["serviceSeries", ["churchId"]],
            serviceSeriesRevisions: ["serviceSeriesRevision", []],
            serviceSeriesPauses: ["serviceSeriesPause", []],
            serviceSeriesPositions: ["serviceSeriesPosition", []],
            services: ["service", ["churchId"]],
            servicePositions: ["servicePosition", []],
            schedules: ["schedule", []],
            assignments: ["assignment", []],
            swapRequests: ["swapRequest", ["churchId"]],
            unavailabilities: ["unavailability", ["personId"]],
            privacyNoticeDraft: ["privacyNoticeDraft", ["churchId"]],
            privacyNoticeVersions: ["privacyNoticeVersion", ["churchId"]],
            invitations: ["invitation", ["churchId", "tokenHash"]],
            auditLog: ["auditLog", ["churchId"]],
        };
        /** Tables that never leave the Instance: logins, the platform, Notifications, links, mailings, integrations. */
        const neverExported = [
            ...["user", "session", "account", "verification", "rateLimit", "apikey", "twoFactor", "_prisma_migrations"],
            ...["rateLimiterFlexible", "idempotencyKey", "upload", "churchExport", "evolutionSettings", "metaSettings", "metaTemplate"],
            ...["webhookEndpoint", "webhookDelivery", "privacyNoticeMailing", "responseLink", "communicatedAssignment", "sentReminder"],
            ...["pendingNotification", "notification", "notificationDelivery", "notificationAssignmentState"],
            ...["evolutionDeliveryAttempt", "metaDeliveryAttempt", "evolutionDeliveryReceipt"],
        ];

        const columns = await db.$queryRaw<{ table: string; column: string }[]>`
            SELECT table_name AS "table", column_name AS "column" FROM information_schema.columns WHERE table_schema = 'public'`;
        const tables = new Set(columns.map(({ table }) => table));
        expect([...Object.values(exportedTables).map(([table]) => table), ...neverExported].toSorted()).toEqual([...tables].toSorted());

        expect(Object.keys(rows)).toEqual(Object.keys(exportedTables));
        for (const [entity, [table, leftOut]] of Object.entries(exportedTables)) {
            const [row] = rows[entity]!;
            if (!row) continue;
            const added = entity === "persons" ? ["hadLogin", "hadInvitation"] : [];
            const expected = columns.filter((column) => column.table === table).map(({ column }) => column);
            const found = [...Object.keys(row).filter((key) => !added.includes(key)), ...leftOut];
            expect({ entity, columns: found.toSorted() }).toEqual({ entity, columns: expected.toSorted() });
        }
        const empty = Object.keys(rows).filter((entity) => !rows[entity]!.length);
        expect(empty).toEqual([]);
    });
});
