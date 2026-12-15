import { afterEach, describe, expect, it, vi } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listAuditLogs, listChurchAuditLogs, personPrivacyHistory } from "@/features/audit/service";
import { listChurchesQuery } from "@/features/churches/schemas";
import { deleteChurch, listChurches, resolveChurchContext } from "@/features/churches/service";
import { participationQuery } from "@/features/reports/schemas";
import { participationReport } from "@/features/reports/service";
import { implicitPositionId } from "@/features/services/plan";
import { createUpload, deleteStaleUploads } from "@/features/uploads/service";
import type { Actor } from "@/lib/auth";
import { createExportKey, writeChurchExport } from "@/lib/church-export-format";
import { db } from "@/lib/db";
import { deleteFile, uploadFile } from "@/lib/storage";
import { EXPORT_PASSWORD, PNG, exportFile, exported, fullChurch, imported, opened, refusal, uploaded } from "@test/db/church-transfer";
import { queuedEmails } from "@test/db/emails";
import {
    administeredChurch,
    apiKeyActorFor,
    createChurchRow,
    instanceAdministrator,
    linkLogin,
    personWithoutLogin,
    queuedJobs,
    regularLogin,
} from "@test/db/factories";
import { storedFiles } from "@test/helpers/memory-storage";
import {
    currentChurchImports,
    endChurchImports,
    getChurchImport,
    listChurchImports,
    runChurchImport,
    startChurchImport,
} from "./church-import";
import { churchImportSchema, listChurchImportsQuery } from "./schemas";

vi.mock("@/lib/storage", async () => {
    const memory = await import("@test/helpers/memory-storage");
    return { ...memory, uploadFile: vi.fn(memory.uploadFile), deleteFile: vi.fn(memory.deleteFile) };
});

const firstPage = listChurchImportsQuery.parse({});
/** Deriving a key from a password is slow on purpose, and these tests do it several times: 15 s is short on a busy machine. */
const SLOW = { timeout: 45_000 };

afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
});

type Context = Awaited<ReturnType<typeof administeredChurch>>["context"];
type Opened = Awaited<ReturnType<typeof opened>>;

/** The export with what `change` does to its rows and photos, whole again: good bytes that say something else. */
async function rewritten(context: Context, change: (contents: Pick<Opened, "rows" | "photos">) => void) {
    const { manifest, rows, photos } = await opened(context, await exported(context));
    change({ rows, photos });
    const content = writeChurchExport({
        key: await createExportKey(EXPORT_PASSWORD),
        adveniaVersion: manifest.adveniaVersion,
        exportedAt: manifest.exportedAt,
        sourceChurch: manifest.sourceChurch,
        parts: [
            ...Object.entries(rows).map(([entity, entries]) => ({
                entity,
                async *rows() {
                    yield* entries;
                },
            })),
            ...Object.entries(photos).map(([name, bytes]) => ({
                name,
                async *content() {
                    yield bytes;
                },
            })),
        ],
    });
    return new Uint8Array(Buffer.concat(await Array.fromAsync(content)));
}

const photoFiles = () => [...storedFiles.keys()].filter((key) => key.startsWith("persons/photos/"));
const counts = async () => ({
    churches: await db.church.count(),
    persons: await db.person.count(),
    audit: await db.auditLog.count({ where: { imported: true } }),
});

describe("who may import a Church", () => {
    it("is the Instance administrator, from a session: for anyone else nothing is uploaded, started or read", SLOW, async () => {
        const { context } = await administeredChurch();
        const file = await exportFile(context);
        const instance = await instanceAdministrator();
        const uploadId = await uploaded(instance.actor, file);
        const { id } = await startChurchImport(instance.actor, { uploadId, password: EXPORT_PASSWORD, slug: "elsewhere" });

        const calls = (actor: Actor) => [
            uploaded(actor, file),
            startChurchImport(actor, { uploadId, password: EXPORT_PASSWORD }),
            listChurchImports(actor, firstPage),
            currentChurchImports(actor),
            getChurchImport(actor, id),
        ];
        for (const run of calls(apiKeyActorFor({ id: instance.login.id, role: "admin" }))) {
            expect(await refusal(run)).toBe("403 SESSION_REQUIRED");
        }
        for (const run of calls(context.actor)) expect(await refusal(run)).toBe("403 FORBIDDEN");
    });

    it("may send a larger file than other uploads, up to its own limit", async () => {
        const { actor } = await instanceAdministrator();
        const tenMegabytes = 10 * 1024 * 1024;
        const send = (purpose: "churchImport" | undefined, declaredSize: number) =>
            createUpload(actor, { purpose, fileName: "a", contentType: "a/b", declaredSize, body: new Response("a").body });
        expect(await refusal(send(undefined, tenMegabytes + 1))).toBe("413 FILE_TOO_LARGE");
        expect(await refusal(send("churchImport", tenMegabytes + 1))).toBe("done");
        expect(await refusal(send("churchImport", 1024 * 1024 * 1024 + 1))).toBe("413 FILE_TOO_LARGE");
    });
});

describe("starting an import", () => {
    it("refuses a wrong password, what is no export, a newer format and a damaged file, writing nothing", async () => {
        const { context } = await administeredChurch();
        const file = await exportFile(context);
        const { actor } = await instanceAdministrator();
        const start = async (bytes: Uint8Array<ArrayBuffer>, password = EXPORT_PASSWORD) =>
            refusal(startChurchImport(actor, { uploadId: await uploaded(actor, bytes), password, slug: "elsewhere" }));
        const newer = file.slice();
        new DataView(newer.buffer).setUint16(8, 2);

        expect(await start(file, "another password")).toBe("400 CHURCH_IMPORT_WRONG_PASSWORD");
        expect(await start(new TextEncoder().encode("a spreadsheet, say, and not an export"))).toBe("400 CHURCH_IMPORT_NOT_AN_EXPORT");
        expect(await start(newer)).toBe("400 CHURCH_IMPORT_FORMAT_TOO_NEW");
        expect(await start(file.slice(0, 200))).toBe("400 CHURCH_IMPORT_CORRUPTED");

        expect(await db.churchImport.count()).toBe(0);
        expect(await queuedJobs("church-transfer.import")).toEqual([]);
    });

    it("refuses an address taken or reserved here, naming the Church, and takes another for the same upload", async () => {
        const { church, context } = await administeredChurch({ name: "Central", slug: "central" });
        const { actor } = await instanceAdministrator();
        const uploadId = await uploaded(actor, await exportFile(context));
        const start = (slug?: string) => startChurchImport(actor, { uploadId, password: EXPORT_PASSWORD, slug });

        await expect(start()).rejects.toMatchObject({
            ...{ status: 409, code: "CHURCH_IMPORT_SLUG_TAKEN" },
            details: { slug: church.slug, sourceChurchName: "Central" },
        });
        expect(await refusal(start("settings"))).toBe("409 CHURCH_IMPORT_SLUG_TAKEN");

        const started = churchImportSchema.parse(await start("central-2"));
        expect(started).toMatchObject({ status: "queued", sourceChurchName: "Central", slug: "central-2", churchId: null });
        expect(await queuedJobs("church-transfer.import")).toEqual([{ importId: started.id }]);
        // Used now: the same upload starts no second import
        expect(await refusal(start("central-3"))).toBe("400 UPLOAD_NOT_CLAIMABLE");
    });

    it("takes the exported address when it is free here", async () => {
        const { church, context } = await administeredChurch({ slug: "central" });
        const file = await exportFile(context);
        const { actor } = await instanceAdministrator();
        await deleteChurch(actor, church.id, { name: church.name });

        expect(await imported(actor, file)).toMatchObject({ status: "done", slug: "central" });
    });

    it("keeps the password nowhere, and the file's key only until the import ends", async () => {
        const { context } = await administeredChurch();
        const { actor } = await instanceAdministrator();
        const uploadId = await uploaded(actor, await exportFile(context));
        const { id } = await startChurchImport(actor, { uploadId, password: EXPORT_PASSWORD, slug: "elsewhere" });
        const row = () => db.churchImport.findUniqueOrThrow({ where: { id } });

        const stored = JSON.stringify([await row(), await db.auditLog.findMany()]);
        expect(stored).not.toContain(EXPORT_PASSWORD);
        expect((await row()).sealedKey).toEqual(expect.any(String));
        expect(JSON.stringify(await getChurchImport(actor, id))).not.toContain((await row()).sealedKey);

        await runChurchImport({ importId: id });
        expect(await row()).toMatchObject({ status: "done", sealedKey: null, uploadId: null, fileKey: null });
    });

    it("is five times per hour for each Instance administrator, refusals counted", async () => {
        const { context } = await administeredChurch();
        const { actor } = await instanceAdministrator();
        const uploadId = await uploaded(actor, await exportFile(context));
        const start = (password: string) => refusal(startChurchImport(actor, { uploadId, password, slug: "elsewhere" }));

        for (let guess = 1; guess <= 5; guess++) expect(await start(`guess ${guess}`)).toBe("400 CHURCH_IMPORT_WRONG_PASSWORD");
        expect(await start(EXPORT_PASSWORD)).toBe("429 TOO_MANY_REQUESTS");
        const colleague = await instanceAdministrator();
        expect(await imported(colleague.actor, await exportFile(context), "elsewhere")).toMatchObject({ status: "done" });
    });
});

describe("the imported Church", () => {
    it("holds every row of the file under new ids, its references among them and its order kept", SLOW, async () => {
        const f = await fullChurch();
        const file = await exportFile(f.context);
        const { actor } = await instanceAdministrator();
        const { churchId } = await imported(actor, file, "imported");

        const original = await opened(f.context, (await db.churchExport.findFirstOrThrow({ select: { id: true } })).id);
        // Exporting it in turn, by an administrator of its own, shows what it holds
        await db.church.update({ where: { id: churchId! }, data: { active: true } });
        const own = await regularLogin();
        await linkLogin(own.login, { id: churchId! }, { churchAdministrator: true });
        const copy = await opened(...(await exportedBy(own.actor, churchId!)));

        // Rows keep their order, so the source's ids can be told from where they stand
        const newIds = new Map<string, string>();
        for (const [entity, rows] of Object.entries(original.rows)) {
            if (entity === "invitations") continue;
            rows.forEach(({ id }, index) => newIds.set(id as string, copy.rows[entity]![index]!.id as string));
        }
        expect([...newIds.values()].filter((id) => newIds.has(id))).toEqual([]);
        const translated = (value: unknown) =>
            JSON.parse(JSON.stringify(value).replace(/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/g, (id) => newIds.get(id) ?? id)) as Record<
                string,
                unknown
            >;

        /** What an import changes in each entity on purpose: logins and their roles stay behind. */
        const changed: Record<string, Record<string, unknown>> = {
            church: { slug: "imported", updatedAt: expect.any(String) },
            links: { churchAdministrator: false },
            schedules: { publishedById: null, publishedFromFingerprint: null },
            privacyNoticeVersions: { publishedById: null },
        };
        for (const [entity, rows] of Object.entries(original.rows)) {
            if (entity === "invitations" || entity === "auditLog") continue;
            const expected = rows.map((row) => ({
                ...translated(row),
                ...changed[entity],
                // Whoever had a login has an Invitation to one here
                ...(entity === "persons" && { hadLogin: false, hadInvitation: Boolean(row.hadLogin || row.hadInvitation) }),
            }));
            expect({ entity, rows: copy.rows[entity]!.slice(0, rows.length) }).toEqual({ entity, rows: expected });
        }
        const invited = original.rows.persons!.filter(({ hadLogin, hadInvitation }) => hadLogin || hadInvitation);
        expect(copy.rows.invitations!.map(({ personId }) => personId).toSorted()).toEqual(
            invited.map(({ id }) => newIds.get(id as string)).toSorted(),
        );
        for (const invitation of copy.rows.invitations!) expect(invitation).toMatchObject({ sentAt: null, expiresAt: null });
        expect(copy.rows.schedules).toMatchObject([{ publishedPositions: [{ positionId: expect.stringMatching(/^implicit:/) }] }]);
        expect(copy.photos).toEqual(
            Object.fromEntries(
                Object.entries(original.photos).map(([name, bytes]) => [`photos/${newIds.get(name.replace("photos/", ""))}`, bytes]),
            ),
        );
    });

    async function exportedBy(actor: Actor, churchId: string) {
        const context = await resolveChurchContext(actor, { id: churchId });
        return [context, await exported(context)] as const;
    }

    it("arrives deactivated and marked as imported, with its settings, no Default Ministries and no integration", async () => {
        const f = await fullChurch();
        const { actor } = await instanceAdministrator();
        const file = await exportFile(f.context);
        vi.setSystemTime(new Date("2028-06-05T09:00:00Z"));

        const { churchId } = await imported(actor, file, "imported");

        const { data } = await listChurches(actor, listChurchesQuery.parse({ search: "imported" }));
        expect(data).toMatchObject([
            { id: churchId, name: "Central", active: false, importedAt: new Date("2028-06-05T09:00:00Z"), requireConsent: false },
        ]);
        expect(data[0]).toMatchObject({ administratorCount: 0, dataProtectionContact: { email: "privacy@example.com" } });
        expect(await db.webhookEndpoint.count({ where: { churchId: churchId! } })).toBe(0);
        const ministries = await db.ministry.findMany({ where: { churchId: churchId! }, orderBy: { id: "asc" } });
        expect(ministries.map(({ name }) => name)).toEqual(["Sound", "Extinct", "Music"]);
        const source = await db.church.findUniqueOrThrow({ where: { id: f.church.id } });
        expect(source).toMatchObject({ active: true, importedAt: null });
    });

    it("has its own Persons, without a login, never merged with who has the same e-mail here", async () => {
        const f = await fullChurch();
        const { actor } = await instanceAdministrator();
        const before = await db.person.findMany({ orderBy: { id: "asc" } });

        const { churchId } = await imported(actor, await exportFile(f.context), "imported");

        const people = await db.person.findMany({ where: { links: { some: { churchId: churchId! } } }, include: { links: true } });
        expect(people.map(({ name }) => name)).toContain("Otávio Login");
        for (const person of people) {
            expect(person.userId).toBeNull();
            expect(person.links).toHaveLength(1);
        }
        expect(people.filter(({ id }) => before.some((person) => person.id === id))).toEqual([]);
        const untouched = await db.person.findMany({ where: { id: { in: before.map(({ id }) => id) } }, orderBy: { id: "asc" } });
        expect(untouched).toEqual(before);
    });

    it("keeps the proof of Consent, and a pending one waiting without a link that works", async () => {
        const { church, context } = await administeredChurch();
        const pending = await personWithoutLogin(church, { name: "Pendente" });
        await db.link.updateMany({
            where: { personId: pending.person.id },
            data: { consentState: "pending", consentSentAt: new Date(), consentExpiresAt: new Date("2099-01-01"), consentNonce: "nonce" },
        });
        const { actor } = await instanceAdministrator();
        const { churchId } = await imported(actor, await exportFile(context), "imported");

        const link = await db.link.findFirstOrThrow({ where: { churchId: churchId!, person: { name: "Pendente" } } });
        expect(link).toMatchObject({ consentState: "pending", consentExpiresAt: new Date("2099-01-01"), consentNonce: null });
    });

    it("gives the same Reports as the source", async () => {
        const f = await fullChurch();
        const { actor } = await instanceAdministrator();
        const { churchId } = await imported(actor, await exportFile(f.context), "imported");
        const report = async (id: string) => {
            const query = participationQuery.parse({ from: "2028-01-01", to: "2028-12-31" });
            const { totals, rows } = await participationReport(await resolveChurchContext(actor, { id }), query);
            return { totals, rows: rows.map(({ person, ...row }) => ({ ...row, name: person?.name })) };
        };
        const source = await report(f.church.id);
        expect(source.rows).not.toEqual([]);
        expect(await report(churchId!)).toEqual(source);
    });

    it("sends nothing to anyone: only its starter is told", async () => {
        const f = await fullChurch();
        const file = await exportFile(f.context);
        const { actor, login } = await instanceAdministrator();
        const state = async () => ({
            notifications: await db.notification.count(),
            deliveries: await db.notificationDelivery.count(),
            invitationsSent: await db.invitation.count({ where: { sentAt: { not: null } } }),
            emails: (await queuedEmails()).length,
        });
        const before = await state();

        await imported(actor, file, "imported");

        expect(await state()).toEqual({ ...before, emails: before.emails + 1 });
        expect((await queuedEmails()).at(-1)).toMatchObject({
            ...{ template: "church-imported", to: login.email },
            props: { church: "Central", url: "http://localhost:3000/imported" },
        });
    });

    it("keeps the source's audit log as history of its own, and the Instance's log tells where it came from", async () => {
        const f = await fullChurch();
        const { actor, login } = await instanceAdministrator();
        const { id, churchId } = await imported(actor, await exportFile(f.context), "imported");
        const log = async (context: Context, action: string) =>
            (await listChurchAuditLogs(context, listAuditLogsQuery.parse({ action }))).data;
        const context = await resolveChurchContext(actor, { id: churchId! });

        const [source] = await log(f.context, "church.update");
        expect(source).toMatchObject({ imported: false, user: { id: f.context.actor.userId } });
        const [entry] = await log(context, "church.update");
        expect(entry).toMatchObject({ imported: true, user: null, entity: "church", entityId: churchId, metadata: source!.metadata });
        expect(entry!.createdAt).toEqual(source!.createdAt);
        const registered = await log(context, "person.create");
        expect(registered.map(({ entityName }) => entityName)).toContain("Ivo Convidado");

        const { data } = await listAuditLogs(actor, listAuditLogsQuery.parse({ action: "church.imported" }));
        expect(data).toMatchObject([
            {
                ...{ user: { id: login.id }, entity: "church", entityId: churchId, imported: false },
                metadata: { importId: id, sourceChurchId: f.church.id, formatVersion: 1, counts: { church: 1, assignments: 1 } },
            },
        ]);
    });

    it("keeps what a person's history says about them, its actors told as the source's, their own acts as theirs", async () => {
        const f = await fullChurch();
        const { actor } = await instanceAdministrator();
        const { churchId } = await imported(actor, await exportFile(f.context), "imported");
        const history = async (id: string, personId: string) =>
            (await personPrivacyHistory(id, personId)).map(({ actor: { kind }, ...entry }) => ({ ...entry, kind }));
        const importedHistory = async (name: string) => {
            const { id } = await db.person.findFirstOrThrow({ where: { name, links: { some: { churchId: churchId! } } } });
            return history(churchId!, id);
        };
        const acts = (entries: Awaited<ReturnType<typeof history>>) => entries.map(({ action }) => action);

        // The leader's is told by the id inside the entry, not by what the entry is about
        const leader = await importedHistory("Otávio Login");
        expect(leader).toContainEqual(expect.objectContaining({ action: "ministry.leader-add", kind: "source" }));
        expect(acts(leader)).toEqual(acts(await history(f.church.id, f.login.personId)));
        const minor = await importedHistory("Lia Menor");
        expect(minor).toContainEqual(expect.objectContaining({ action: "person.create", kind: "source" }));
        expect(minor).toContainEqual(expect.objectContaining({ action: "consent.give", kind: "you" }));
    });

    it("can be imported again after it is deleted, and beside itself", async () => {
        const f = await fullChurch();
        const file = await exportFile(f.context);
        const { actor } = await instanceAdministrator();
        const first = await imported(actor, file, "imported");
        await deleteChurch(actor, first.churchId!, { name: "Central" });

        const second = await imported(actor, file, "imported");
        const third = await imported(actor, file, "imported-too");

        expect([second.status, third.status]).toEqual(["done", "done"]);
        expect(new Set([first.churchId, second.churchId, third.churchId]).size).toBe(3);
    });
});

describe("a file that isn't what it should be", () => {
    it.each<[string, (contents: Pick<Opened, "rows" | "photos">) => void]>([
        ["a reference to a row it doesn't hold", ({ rows }) => (rows.links![0]!.personId = "nobody")],
        ["a value this Instance doesn't know", ({ rows }) => (rows.links![0]!.consentState = "assumed")],
        ["two Churches", ({ rows }) => rows.church!.push({ ...rows.church![0]!, id: "another" })],
        ["an entity missing", ({ rows }) => delete rows.swapRequests],
        ["a photo that is no image", ({ photos }) => (photos[Object.keys(photos)[0]!] = Buffer.from("<svg/>"))],
        ["a photo of no one", ({ photos }) => (photos["photos/nobody"] = Buffer.from(PNG))],
        ["a photo too large", ({ photos }) => (photos[Object.keys(photos)[0]!] = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]))],
    ])("is refused whole: %s", async (_case, change) => {
        const f = await fullChurch();
        const file = await rewritten(f.context, change);
        const { actor } = await instanceAdministrator();
        const [before, photosBefore] = [await counts(), photoFiles()];

        expect(await imported(actor, file, "imported")).toMatchObject({
            ...{ status: "failed", failureCode: "CHURCH_IMPORT_CORRUPTED", churchId: null },
        });

        expect(await counts()).toEqual(before);
        expect(photoFiles()).toEqual(photosBefore);
    });

    it("fails at the byte that changed, however far into the file, with nothing written", async () => {
        const f = await fullChurch();
        const file = await exportFile(f.context);
        // Enough photos to have the damage past the first segment, which the request already reads
        const damaged = await rewritten(f.context, ({ photos }) => {
            photos[Object.keys(photos)[0]!] = Buffer.concat([PNG, Buffer.alloc(200 * 1024)]);
        });
        damaged[damaged.length - 20_000]! ^= 1;
        const { actor, login } = await instanceAdministrator();
        const before = await counts();

        const failed = await imported(actor, damaged, "imported");

        expect(failed).toMatchObject({ status: "failed", failureCode: "CHURCH_IMPORT_CORRUPTED", finishedAt: expect.any(Date) });
        expect(await counts()).toEqual(before);
        expect((await queuedEmails()).at(-1)).toMatchObject({
            ...{ template: "church-import-failed", to: login.email },
            props: { church: "Central", failure: "CHURCH_IMPORT_CORRUPTED", url: "http://localhost:3000/churches" },
        });
        // A failure costs only time: another upload follows
        expect(await imported(actor, file, "imported")).toMatchObject({ status: "done" });
    });

    it("has the Privacy notice's texts cleaned again, as any text that arrives", async () => {
        const f = await fullChurch();
        const file = await rewritten(f.context, ({ rows }) => {
            rows.privacyNoticeVersions![0]!.texts = { en: '<p onclick="steal()">Notice</p><script>steal()</script>' };
        });
        const { actor } = await instanceAdministrator();
        const { churchId } = await imported(actor, file, "imported");
        const version = await db.privacyNoticeVersion.findFirstOrThrow({ where: { churchId: churchId! } });
        expect(version.texts).toEqual({ en: "<p>Notice</p>" });
    });

    it("skips a MinistryPersonPosition whose Position is missing while preserving allPositions = false", async () => {
        const f = await fullChurch();
        const file = await rewritten(f.context, ({ rows }) => {
            rows.ministryPersonPositions![0]!.positionId = "missing-position-id";
        });
        const { actor } = await instanceAdministrator();
        const result = await imported(actor, file, "imported-missing-pos");
        expect(result).toMatchObject({ status: "done" });
        const restricted = await db.ministryPerson.findFirstOrThrow({
            where: { ministry: { churchId: result.churchId!, name: "Music" }, deletedAt: null },
            select: { allPositions: true, positions: { select: { id: true } } },
        });
        expect(restricted).toEqual({ allPositions: false, positions: [] });
    });

    it("keeps naming as one a Position that is gone", async () => {
        const f = await fullChurch();
        const file = await rewritten(f.context, ({ rows }) => {
            const [schedule] = rows.schedules!;
            rows.assignments![0]!.positionId = "gone";
            schedule!.publishedPositions = [{ positionId: "gone", name: "Old desk", target: 1 }];
            schedule!.targetOverrides = { gone: 2, [implicitPositionId(schedule!.ministryId as string)]: 3 };
        });
        const { actor } = await instanceAdministrator();
        const { churchId } = await imported(actor, file, "imported");

        const schedule = await db.schedule.findFirstOrThrow({
            where: { service: { churchId: churchId! } },
            include: { assignments: { select: { positionId: true } } },
        });
        const gone = schedule.assignments[0]!.positionId;
        expect(gone).not.toBe("gone");
        expect(schedule.publishedPositions).toEqual([{ positionId: gone, name: "Old desk", target: 1 }]);
        expect(schedule.targetOverrides).toEqual({ [gone]: 2, [implicitPositionId(schedule.ministryId)]: 3 });
    });
});

describe("a job that goes wrong", () => {
    it("leaves no row and no photo when the write fails midway", async () => {
        const f = await fullChurch();
        // Two Links of one Person are refused by the database alone, long after the Church and its people were written
        const file = await rewritten(f.context, ({ rows }) => {
            const [first, ...others] = rows.links!;
            others[0]!.personId = first!.personId;
        });
        const { actor } = await instanceAdministrator();
        const [before, photosBefore] = [await counts(), photoFiles()];

        const failed = await imported(actor, file, "imported");

        expect(failed).toMatchObject({ status: "failed", failureCode: "CHURCH_IMPORT_FAILED", churchId: null });
        expect(vi.mocked(uploadFile).mock.calls.filter(([{ key }]) => key.startsWith("persons/photos/"))).toHaveLength(2);
        expect(photoFiles()).toEqual(photosBefore);
        expect(await counts()).toEqual(before);
        expect(await db.churchImport.findUnique({ where: { id: failed.id } })).toMatchObject({ sealedKey: null, fileKey: null });
    });

    it("fails when another Church took the address meanwhile", async () => {
        const { context } = await administeredChurch();
        const { actor } = await instanceAdministrator();
        const uploadId = await uploaded(actor, await exportFile(context));
        const { id } = await startChurchImport(actor, { uploadId, password: EXPORT_PASSWORD, slug: "contested" });
        await createChurchRow({ slug: "contested" });

        await runChurchImport({ importId: id });

        expect(await getChurchImport(actor, id)).toMatchObject({ status: "failed", failureCode: "CHURCH_IMPORT_SLUG_TAKEN" });
    });

    it("starts over when an earlier run died midway, and runs no second time once done", async () => {
        const { context } = await administeredChurch();
        const { actor } = await instanceAdministrator();
        const uploadId = await uploaded(actor, await exportFile(context));
        const { id } = await startChurchImport(actor, { uploadId, password: EXPORT_PASSWORD, slug: "elsewhere" });
        await db.churchImport.update({ where: { id }, data: { status: "importing" } });

        await runChurchImport({ importId: id });
        const done = await getChurchImport(actor, id);
        expect(done.status).toBe("done");

        await runChurchImport({ importId: id });
        expect(await getChurchImport(actor, id)).toEqual(done);
        expect(await db.church.count({ where: { slug: "elsewhere" } })).toBe(1);
    });

    it("imports once when two runs of it overlap", async () => {
        const f = await fullChurch();
        const { actor } = await instanceAdministrator();
        const uploadId = await uploaded(actor, await exportFile(f.context));
        const { id } = await startChurchImport(actor, { uploadId, password: EXPORT_PASSWORD, slug: "elsewhere" });

        await Promise.all([runChurchImport({ importId: id }), runChurchImport({ importId: id })]);

        const { status, churchId } = await getChurchImport(actor, id);
        expect(status).toBe("done");
        expect(await db.church.count({ where: { slug: "elsewhere" } })).toBe(1);
        const people = await db.person.findMany({
            where: { photoKey: { not: null }, links: { some: { churchId: churchId! } } },
            select: { photoKey: true },
        });
        // The run that stopped took back only its own photos
        expect(people).toHaveLength(2);
        for (const { photoKey } of people) expect(storedFiles.has(photoKey!)).toBe(true);
    });

    it("tells no one who operates the Instance no more", async () => {
        const { context } = await administeredChurch();
        const { actor, login } = await instanceAdministrator();
        const uploadId = await uploaded(actor, await exportFile(context));
        const { id } = await startChurchImport(actor, { uploadId, password: EXPORT_PASSWORD, slug: "elsewhere" });
        await db.user.update({ where: { id: login.id }, data: { role: "user" } });
        const before = await queuedEmails();

        await runChurchImport({ importId: id });

        expect(await db.churchImport.findUnique({ where: { id }, select: { status: true } })).toEqual({ status: "done" });
        expect(await queuedEmails()).toEqual(before);
    });
});

describe("the list of imports", () => {
    it("shows every import, newest first, with the Church it created or why it failed", async () => {
        const { context } = await administeredChurch({ name: "Central" });
        const file = await exportFile(context);
        const { actor } = await instanceAdministrator();
        const done = await imported(actor, file, "one");
        const bad = await rewritten(context, ({ rows }) => delete rows.positions);
        const failed = await imported(actor, bad, "two");

        const { data, pagination } = await listChurchImports(actor, firstPage);

        expect(pagination).toEqual({ page: 1, pageSize: 20, total: 2 });
        expect(data.map((item) => churchImportSchema.parse(item))).toMatchObject([
            { id: failed.id, status: "failed", failureCode: "CHURCH_IMPORT_CORRUPTED", churchId: null },
            { id: done.id, status: "done", failureCode: null, sourceChurchName: "Central", slug: "one", churchId: done.churchId },
        ]);
        expect(await refusal(getChurchImport(actor, "nothing"))).toBe("404 CHURCH_IMPORT_NOT_FOUND");
    });

    it("has as current those in progress, however many came after, then those that failed in the last 7 days", async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2028-06-01T12:00:00Z") });
        const { actor, login } = await instanceAdministrator();
        const row = (id: string, status: "importing" | "done" | "failed", finished: string | null = null) => ({
            ...{ id, status, userId: login.id, slug: id, sourceChurchName: id },
            ...{ createdAt: new Date("2028-05-01T12:00:00Z"), finishedAt: finished && new Date(finished) },
        });
        await db.churchImport.createMany({
            data: [
                row("running", "importing"),
                row("old", "failed", "2028-05-25T12:00:00Z"),
                row("lately", "failed", "2028-05-25T12:00:01Z"),
                ...Array.from({ length: 25 }, (_, index) => ({
                    ...row(`done-${index}`, "done", "2028-06-01T11:00:00Z"),
                    createdAt: new Date(),
                })),
            ],
        });

        expect((await currentChurchImports(actor)).map(({ id }) => id)).toEqual(["running", "lately"]);
    });
});

describe("maintenance", () => {
    it("erases a file never imported after 24 hours", async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2028-06-01T12:00:00Z") });
        const { context } = await administeredChurch();
        const { actor } = await instanceAdministrator();
        const uploadId = await uploaded(actor, await exportFile(context));
        await db.upload.update({ where: { id: uploadId }, data: { createdAt: new Date() } });
        const { key } = await db.upload.findUniqueOrThrow({ where: { id: uploadId } });

        vi.setSystemTime(new Date("2028-06-02T12:00:01Z"));
        await deleteStaleUploads();

        expect(storedFiles.has(key)).toBe(false);
    });

    it("fails an import left by a job that died, with its key, its file and word of it", async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: new Date("2028-06-01T12:00:00Z") });
        const { context } = await administeredChurch();
        const { actor } = await instanceAdministrator();
        const uploadId = await uploaded(actor, await exportFile(context));
        const { id } = await startChurchImport(actor, { uploadId, password: EXPORT_PASSWORD, slug: "elsewhere" });
        const { fileKey } = await db.churchImport.findUniqueOrThrow({ where: { id } });

        // Its job may still be working
        vi.setSystemTime(new Date("2028-06-01T13:59:00Z"));
        expect(await endChurchImports()).toBe(0);
        expect((await getChurchImport(actor, id)).status).toBe("queued");

        vi.setSystemTime(new Date("2028-06-01T14:01:00Z"));
        expect(await endChurchImports()).toBe(1);
        expect(await getChurchImport(actor, id)).toMatchObject({ status: "failed", failureCode: "CHURCH_IMPORT_FAILED" });
        expect(await db.churchImport.findUnique({ where: { id } })).toMatchObject({ sealedKey: null, fileKey: null });
        expect(storedFiles.has(fileKey!)).toBe(false);
        expect((await queuedEmails()).at(-1)).toMatchObject({ template: "church-import-failed" });
    });

    it("erases at its next run a file the storage didn't", async () => {
        const { context } = await administeredChurch();
        const { actor } = await instanceAdministrator();
        const uploadId = await uploaded(actor, await exportFile(context));
        const { id } = await startChurchImport(actor, { uploadId, password: EXPORT_PASSWORD, slug: "elsewhere" });
        const { fileKey } = await db.churchImport.findUniqueOrThrow({ where: { id } });
        vi.mocked(deleteFile).mockRejectedValueOnce(new Error("storage went away"));

        await runChurchImport({ importId: id });

        expect((await getChurchImport(actor, id)).status).toBe("done");
        expect(storedFiles.has(fileKey!)).toBe(true);
        expect(await endChurchImports()).toBe(1);
        expect(storedFiles.has(fileKey!)).toBe(false);
        expect(await endChurchImports()).toBe(0);
    });
});
