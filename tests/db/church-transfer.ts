// Shared set-up of the Church export and import service tests: a Church with one of everything, its export and what the
// file holds. The test file mocks `@/lib/storage` with the in-memory one.
import { Readable } from "node:stream";
import { vi } from "vitest";
import { getChurchImport, runChurchImport, startChurchImport } from "@/features/church-transfer/church-import";
import { downloadChurchExport, requestChurchExport, runChurchExport } from "@/features/church-transfer/service";
import { type ChurchContext, resolveChurchContext, updateChurch } from "@/features/churches/service";
import {
    addMinistryPerson,
    createMinistry,
    deleteMinistry,
    nameMinistryLeader,
    updateMinistryPersonPositions,
} from "@/features/ministries/service";
import { registerPerson, sendInvitation } from "@/features/persons/service";
import { removePerson } from "@/features/privacy/service";
import { createPosition } from "@/features/positions/service";
import { implicitPositionId } from "@/features/services/plan";
import { createServiceSeries, pauseServiceSeries, updateServiceSeries } from "@/features/services/service";
import { createSwap } from "@/features/swaps/service";
import { createUpload } from "@/features/uploads/service";
import type { Actor } from "@/lib/auth";
import { openChurchExport, readRows } from "@/lib/church-export-format";
import { db } from "@/lib/db";
import { uploadFile } from "@/lib/storage";
import {
    actorFor,
    administeredChurch,
    createLogin,
    instanceAdministrator,
    linkLogin,
    personWithoutLogin,
    publishedService,
    unavailabilityRow,
} from "./factories";
import { managedPerson, publishedNotice } from "./privacy";

export const EXPORT_PASSWORD = "a password only I know";
export const exportRequest = { acknowledged: true, password: EXPORT_PASSWORD };
export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

/** How a call was refused, as "status code"; "done" when it wasn't. */
export const refusal = (run: Promise<unknown>) =>
    run.then(
        () => "done",
        ({ status, code }: { status?: number; code?: string }) => `${status} ${code}`,
    );

/** Requests an export and runs the job it queued, as the worker does. */
export async function exported(context: ChurchContext) {
    const { id } = await requestChurchExport(context, exportRequest);
    await runChurchExport({ exportId: id });
    return id;
}

/** Downloads an export and opens it with its password: the rows of each entity and the bytes of each photo. */
export async function opened(context: ChurchContext, id: string) {
    const file = await downloadChurchExport(context, id);
    const body = Readable.fromWeb(file.body as import("node:stream/web").ReadableStream) as AsyncIterable<Uint8Array>;
    const { manifest, parts } = await openChurchExport(body, { password: EXPORT_PASSWORD });
    const rows: Record<string, Record<string, unknown>[]> = {};
    const photos: Record<string, Buffer> = {};
    for await (const part of parts()) {
        if (part.entity) rows[part.entity] = await Array.fromAsync(readRows(part));
        else photos[part.name] = Buffer.concat(await Array.fromAsync(part.content));
    }
    return { manifest, rows, photos, fileName: file.fileName };
}

/** The bytes of a fresh export of the Church. */
export async function exportFile(context: ChurchContext) {
    const { body } = await downloadChurchExport(context, await exported(context));
    return new Uint8Array(await new Response(body).arrayBuffer());
}

export const uploaded = async (actor: Actor, file: Uint8Array<ArrayBuffer>) =>
    (
        await createUpload(actor, {
            purpose: "churchImport",
            fileName: "central.advenia",
            contentType: "application/octet-stream",
            declaredSize: file.byteLength,
            body: new Response(file).body,
        })
    ).id;

/** Uploads the file, starts its import and runs the job it queued, as the worker does. */
export async function imported(actor: Actor, file: Uint8Array<ArrayBuffer>, slug?: string) {
    const { id } = await startChurchImport(actor, { uploadId: await uploaded(actor, file), password: EXPORT_PASSWORD, slug });
    await runChurchImport({ importId: id });
    return getChurchImport(actor, id);
}

/**
 * A Church moved to this Instance, deactivated as it arrives, and the Instance administrator who moved it. The source
 * goes on, its logins too.
 */
export async function movedChurch(source: ChurchContext) {
    const instance = await instanceAdministrator({ name: "Ines Instância" });
    const { churchId } = await imported(instance.actor, await exportFile(source), "moved");
    return { instance, churchId: churchId! };
}

/**
 * A Church with one of everything an export takes and one of everything it leaves: a minor with a Guardian who
 * consented, an inactive Link, a pending Invitation, a person removed after serving and swapping, deleted rows, photos,
 * Unavailabilities of both owners, and the integrations, Notifications and links around them.
 */
export async function fullChurch() {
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

    const leadPosition = await createPosition(context, music.id, { name: "Lead", defaultCoverage: 1 });

    const login = await createLogin({ name: "Otávio Login", email: "otavio@example.com" });
    await db.user.update({ where: { id: login.id }, data: { locale: "es-419", image: `/api/v1/users/${login.id}/avatar?v=1` } });
    await linkLogin(login, church);
    const leaving = await createLogin({ name: "Zélia Removida", email: "zelia@example.com" });
    await linkLogin(leaving, church);
    for (const { personId } of [login, leaving]) await addMinistryPerson(context, sound.id, { personId });
    await addMinistryPerson(context, music.id, { personId: login.personId });
    await updateMinistryPersonPositions(context, music.id, login.personId, { allPositions: false, positionIds: [leadPosition.id] });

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
