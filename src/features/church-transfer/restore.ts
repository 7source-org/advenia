// What an import makes of the parts of a Church export: checked whole first, then written in one transaction, every row
// under a new id. The reverse of `snapshot.ts`, which says what each entity holds.
import {
    AssignmentStatus,
    Prisma,
    ScheduleStatus,
    ServiceCoverageSource,
    ServiceExceptionField,
    SwapKind,
    SwapStatus,
    SwapVoidReason,
    UnavailabilityKind,
} from "@prisma/client";
import { z } from "zod";
import { AVATAR_MAX_BYTES } from "@/features/avatars/schemas";
import { avatarTypeOf } from "@/features/avatars/service";
import { confirmationDeadlineDaysSchema, reminderDaysSchema } from "@/features/churches/schemas";
import { ministryColorSchema, ministryIconSchema } from "@/features/ministries/schemas";
import { DEACTIVATION_CAUSES } from "@/features/persons/schemas";
import { storePhotoFile } from "@/features/persons/service";
import { sanitizeNoticeHtml } from "@/features/privacy/notice-html";
import { CONSENT_STATES, noticeTextsSchema, retentionMonthsSchema } from "@/features/privacy/schemas";
import { publishedPositionsSchema, targetOverridesSchema } from "@/features/schedules/schemas";
import { announcedHoursSchema } from "@/features/schedules/service-reschedule";
import { positionKeyOf, revisionKeyOf } from "@/features/services/plan";
import { locales } from "@/i18n/config";
import { isTimeZone } from "@/i18n/time-zone";
import { type ExportPart, readRows } from "@/lib/church-export-format";
import { NewIds } from "./new-ids";

type Tx = Prisma.TransactionClient;
type Parts = AsyncIterable<ExportPart>;

/** Rows written at a time: an entity is never whole in memory. */
const BATCH_SIZE = 500;
const PHOTOS = "photos/";

/** The file is whole, as written, and still isn't a Church this Instance can hold. Its message carries no value of it. */
export class UnusableExportError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "UnusableExportError";
    }
}

/** An audit entry's metadata, the file's rows it names (a Ministry's leader, the Links of a batch) under their new ids. */
function translated(value: z.core.util.JSONType, ids: NewIds): z.core.util.JSONType {
    if (typeof value === "string") return ids.named(value);
    if (Array.isArray(value)) return value.map((item) => translated(item, ids));
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, translated(item, ids)]));
}

/** What the import itself decides about the Church, whatever the file says. */
export type ArrivingChurch = { slug: string; importedAt: Date };

const at = z.iso.datetime().transform((value) => new Date(value));
const dates = { createdAt: at, updatedAt: at };
const day = z.iso.date();
const text = z.string();
const count = z.number().int();
const jsonOrNull = <T>(value: T | null) => (value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue));
const noticeTexts = noticeTextsSchema.transform((texts) =>
    Object.fromEntries(Object.entries(texts).map(([locale, html]) => [locale, sanitizeNoticeHtml(html ?? "")])),
);

type UnsentInvitation = { personId: string; inviterId: string | null; asChurchAdministrator: boolean };

type Entity = {
    /** Checks a row, its references included, and gives it its new id */
    read: (row: unknown) => unknown;
    write: (tx: Tx, rows: unknown[]) => Promise<unknown>;
};

/**
 * How each entity's rows are read and written, in the file's order, where a row only refers to those before it. Reading
 * a row leaves it as it is created here: new ids throughout, and nothing of what doesn't cross Instances.
 */
function churchEntities(ids: NewIds, photoKeys: ReadonlyMap<string, string>, arriving: ArrivingChurch) {
    /** The row's own id */
    const own = (entity: string) => text.min(1).transform((id) => ids.of(entity, id));
    /** A row of the file met before this one */
    const of = (entity: string) =>
        text.transform((id, context) => {
            const known = ids.get(entity, id);
            if (known) return known;
            context.addIssue({ code: "custom", message: `names none of the file's ${entity}` });
            return z.NEVER;
        });
    const position = text.min(1).transform((id) => ids.position(id));
    /** An Invitation for each Person who had a login or a pending Invitation, not sent: the Church is silent until activated */
    const unsent = new Map<string, UnsentInvitation>();
    function invite(personId: string, change: Partial<UnsentInvitation>) {
        const invitation = unsent.get(personId);
        if (invitation) unsent.set(personId, { ...invitation, ...change });
    }
    /** The Church being created: the only one there is */
    let churchId = "";

    function entity<Row extends z.ZodType>(row: Row, write: (tx: Tx, rows: z.output<Row>[]) => Promise<unknown>): Entity {
        return { read: (value) => row.parse(value), write: (tx, rows) => write(tx, rows as z.output<Row>[]) };
    }
    const inChurch = <Row extends object>(rows: Row[]) => rows.map((row) => ({ ...row, churchId }));

    const church = z.object({
        id: own("church").transform((id) => (churchId = id)),
        ...{ name: text, country: text, timeZone: text.refine(isTimeZone), defaultLanguage: z.enum(locales) },
        ...{ requireConsent: z.boolean(), retentionMonths: retentionMonthsSchema },
        ...{ confirmationDeadlineDays: confirmationDeadlineDaysSchema, reminderDays: reminderDaysSchema },
        dataProtectionContactName: text.nullable(),
        dataProtectionContactEmail: text.nullable(),
        dataProtectionContactPhone: text.nullable(),
        createdAt: at,
    });
    const ministryLink = z.object({
        ...{ id: own("ministryLinks"), ministryId: of("ministries"), linkId: of("links"), deletedAt: at.nullable() },
        ...dates,
    });
    const pattern = { weekday: count, startTime: text, endTime: text, endsNextDay: z.boolean() };
    const planned = { ministryId: of("ministries"), positionId: of("positions").nullable(), coverageOverride: count.nullable() };
    const reviewed = { needsReview: z.boolean(), deletedAt: at.nullable() };

    const entities = {
        church: entity(church, (tx, [row]) => tx.church.create({ data: { ...row!, ...arriving, active: false } })),
        persons: entity(
            z
                .object({
                    ...{ id: own("persons"), name: text, email: text.nullable(), language: z.enum(locales).nullable() },
                    ...{ phone: text.nullable(), birthDate: at.nullable() },
                    ...{ receiveReminders: z.boolean(), receiveEmail: z.boolean().nullable(), receiveWhatsApp: z.boolean().nullable() },
                    ...{ hadLogin: z.boolean(), hadInvitation: z.boolean(), ...dates },
                })
                .transform(({ hadLogin, hadInvitation, ...row }) => {
                    if (hadLogin || hadInvitation) unsent.set(row.id, { personId: row.id, inviterId: null, asChurchAdministrator: false });
                    return row;
                }),
            (tx, rows) => tx.person.createMany({ data: rows.map((row) => ({ ...row, photoKey: photoKeys.get(row.id) })) }),
        ),
        links: entity(
            z
                .object({
                    ...{ id: own("links"), personId: of("persons"), active: z.boolean() },
                    ...{ deactivatedAt: at.nullable(), deactivationCause: z.enum(DEACTIVATION_CAUSES).nullable() },
                    ...{ guardianName: text.nullable(), guardianPhone: text.nullable(), guardianEmail: text.nullable() },
                    ...{ whatsAppToMinor: z.boolean(), whatsAppToGuardian: z.boolean() },
                    ...{ consentState: z.enum(CONSENT_STATES), consentDate: at.nullable(), consentVersion: count.nullable() },
                    ...{ consentLanguage: text.nullable(), consentGivenBy: text.nullable(), consentChannel: text.nullable() },
                    ...{ consentRecipient: text.nullable(), consentSentAt: at.nullable(), consentExpiresAt: at.nullable() },
                    churchAdministrator: z.boolean(),
                    ...{ churchOffice: text.nullable(), notes: text.nullable(), guest: z.boolean(), guestFrom: text.nullable() },
                    ...dates,
                })
                .transform((row) => {
                    // A role only a login holds: whoever had it gets it back by accepting the Invitation
                    if (row.churchAdministrator) invite(row.personId, { asChurchAdministrator: true });
                    return { ...row, churchAdministrator: false };
                }),
            (tx, rows) => tx.link.createMany({ data: inChurch(rows) }),
        ),
        whatsAppAuthorizations: entity(
            z.object({
                ...{ id: own("whatsAppAuthorizations"), linkId: of("links"), recipient: text, phone: text },
                ...{ grantedBy: text, authorizedAt: at, source: text.nullable() },
                ...dates,
            }),
            (tx, rows) => tx.whatsAppAuthorization.createMany({ data: rows }),
        ),
        ministries: entity(
            z.object({
                ...{ id: own("ministries"), name: text, nameKey: text, description: text.nullable(), note: text.nullable() },
                ...{ icon: ministryIconSchema, color: ministryColorSchema, deletedAt: at.nullable() },
                ...dates,
            }),
            (tx, rows) => tx.ministry.createMany({ data: inChurch(rows) }),
        ),
        ministryLeaders: entity(ministryLink, (tx, rows) => tx.ministryLeader.createMany({ data: rows })),
        ministryPeople: entity(
            z.object({
                ...{ id: own("ministryPeople"), ministryId: of("ministries"), linkId: of("links") },
                ...{ allPositions: z.boolean().default(true), deletedAt: at.nullable(), ...dates },
            }),
            (tx, rows) => tx.ministryPerson.createMany({ data: rows }),
        ),
        positions: entity(
            z.object({
                ...{ id: own("positions"), ministryId: of("ministries"), name: text, nameKey: text },
                ...{ defaultCoverage: count, archivedAt: at.nullable() },
                ...dates,
            }),
            (tx, rows) => tx.position.createMany({ data: rows }),
        ),
        ministryPersonPositions: entity(
            z
                .object({
                    id: own("ministryPersonPositions"),
                    ministryPersonId: of("ministryPeople"),
                    positionId: text.min(1).transform((id) => ids.get("positions", id) ?? null),
                    createdAt: at,
                })
                .transform((row) => (row.positionId ? { ...row, positionId: row.positionId } : null)),
            async (tx, rows) => {
                const valid = rows.filter((row): row is NonNullable<typeof row> => row !== null);
                if (valid.length) await tx.ministryPersonPosition.createMany({ data: valid });
            },
        ),
        serviceSeries: entity(
            z.object({ id: own("serviceSeries"), name: text, effectiveStartDate: day, ...pattern, deletedAt: at.nullable(), ...dates }),
            (tx, rows) => tx.serviceSeries.createMany({ data: inChurch(rows) }),
        ),
        serviceSeriesRevisions: entity(
            z.object({
                ...{ id: own("serviceSeriesRevisions"), seriesId: of("serviceSeries"), effectiveDate: day, name: text },
                ...{ ...pattern, deletedAt: at.nullable(), ...dates },
            }),
            (tx, rows) => tx.serviceSeriesRevision.createMany({ data: rows }),
        ),
        serviceSeriesPauses: entity(
            z.object({
                ...{ id: own("serviceSeriesPauses"), seriesId: of("serviceSeries"), startDate: day, endDate: day.nullable() },
                ...{ deletedAt: at.nullable(), ...dates },
            }),
            (tx, rows) => tx.serviceSeriesPause.createMany({ data: rows }),
        ),
        serviceSeriesPositions: entity(
            z
                .object({
                    ...{ id: own("serviceSeriesPositions"), seriesId: of("serviceSeries") },
                    ...{ revisionId: of("serviceSeriesRevisions").nullable(), ...planned, ...reviewed, ...dates },
                })
                .transform((row) => ({
                    ...row,
                    revisionKey: revisionKeyOf(row.revisionId),
                    positionKey: positionKeyOf(row.positionId),
                })),
            (tx, rows) => tx.serviceSeriesPosition.createMany({ data: rows }),
        ),
        services: entity(
            z.object({
                ...{ id: own("services"), seriesId: of("serviceSeries").nullable(), originalWeek: text.nullable() },
                ...{ exceptionFields: z.array(z.enum(ServiceExceptionField)), name: text, localDate: day, startTime: text, endTime: text },
                ...{ endsNextDay: z.boolean(), timeZone: text.refine(isTimeZone), startsAt: at.nullable(), endsAt: at.nullable() },
                ...{ startOffsets: z.array(text), endOffsets: z.array(text), timeRulesVersion: text.nullable() },
                ...{ timeRulesWrittenAt: at.nullable(), startReviewUntil: at.nullable(), endTimeOutOfOrder: z.boolean() },
                ...{ startOffsetChosen: z.boolean(), endOffsetChosen: z.boolean() },
                ...{ cancelledAt: at.nullable(), pausedAt: at.nullable(), deletedAt: at.nullable(), ...dates },
            }),
            (tx, rows) => tx.service.createMany({ data: inChurch(rows) }),
        ),
        servicePositions: entity(
            z
                .object({
                    ...{ id: own("servicePositions"), serviceId: of("services"), coverage: count },
                    ...{ coverageSource: z.enum(ServiceCoverageSource), ...planned, ...reviewed, ...dates },
                })
                .transform((row) => ({ ...row, positionKey: positionKeyOf(row.positionId) })),
            (tx, rows) => tx.servicePosition.createMany({ data: rows }),
        ),
        schedules: entity(
            // Without who published it, a login of the source, nor the fingerprint of a preview made of the source's ids
            z.object({
                ...{ id: own("schedules"), serviceId: of("services"), ministryId: of("ministries"), status: z.enum(ScheduleStatus) },
                targetOverrides: targetOverridesSchema.transform((targets) =>
                    Object.fromEntries(Object.entries(targets).map(([id, target]) => [ids.position(id), target])),
                ),
                publishedPositions: publishedPositionsSchema
                    .nullable()
                    .transform((positions) =>
                        jsonOrNull(positions && positions.map((entry) => ({ ...entry, positionId: ids.position(entry.positionId) }))),
                    ),
                ...{ publishedAt: at.nullable(), requiresPublicationVersion: z.boolean(), confirmationDeadlineDate: day.nullable() },
                pendingRescheduleFrom: announcedHoursSchema.nullable().transform(jsonOrNull),
                ...{ deletedAt: at.nullable(), ...dates },
            }),
            (tx, rows) => tx.schedule.createMany({ data: rows }),
        ),
        assignments: entity(
            z.object({
                ...{ id: own("assignments"), scheduleId: of("schedules"), linkId: of("links").nullable(), positionId: position },
                ...{ status: z.enum(AssignmentStatus), respondedAt: at.nullable(), declinedPositionName: text.nullable() },
                ...{ deletedAt: at.nullable(), ...dates },
            }),
            (tx, rows) => tx.assignment.createMany({ data: rows }),
        ),
        swapRequests: entity(
            z.object({
                ...{ id: own("swapRequests"), ministryId: of("ministries"), kind: z.enum(SwapKind), status: z.enum(SwapStatus) },
                ...{ voidReason: z.enum(SwapVoidReason).nullable(), reason: text.nullable(), resolvedAt: at.nullable() },
                ...{ requesterLinkId: of("links").nullable(), recipientLinkId: of("links").nullable() },
                ...{ requesterAssignmentId: of("assignments"), targetAssignmentId: of("assignments").nullable() },
                resultRequesterAssignmentId: of("assignments").nullable(),
                resultRecipientAssignmentId: of("assignments").nullable(),
                ...dates,
            }),
            (tx, rows) => tx.swapRequest.createMany({ data: inChurch(rows) }),
        ),
        unavailabilities: entity(
            z.object({
                ...{ id: own("unavailabilities"), linkId: of("links"), kind: z.enum(UnavailabilityKind), startDate: at },
                ...{ endDate: at.nullable(), weekday: count.nullable(), startTime: text.nullable(), endTime: text.nullable() },
                ...{ reason: text.nullable(), ...dates },
            }),
            (tx, rows) => tx.unavailability.createMany({ data: rows }),
        ),
        privacyNoticeDraft: entity(
            z.object({
                ...{ id: own("privacyNoticeDraft"), texts: noticeTexts, readyTextId: text.nullable() },
                ...{ readyTextVersion: count.nullable(), retentionMonths: count.nullable(), ...dates },
            }),
            (tx, rows) => tx.privacyNoticeDraft.createMany({ data: inChurch(rows) }),
        ),
        privacyNoticeVersions: entity(
            z.object({
                ...{ id: own("privacyNoticeVersions"), number: count, summary: text.nullable(), texts: noticeTexts },
                ...{ retentionMonths: count.nullable(), fromReadyText: z.boolean(), publishedAt: at },
            }),
            (tx, rows) => tx.privacyNoticeVersion.createMany({ data: inChurch(rows) }),
        ),
        // The source's links are dead: one that was pending becomes an Invitation to be sent, the others are gone
        invitations: entity(
            z
                .object({
                    ...{ id: own("invitations"), personId: of("persons"), inviterId: of("persons").nullable() },
                    asChurchAdministrator: z.boolean(),
                })
                .transform(({ personId, inviterId, asChurchAdministrator }) => invite(personId, { inviterId, asChurchAdministrator })),
            async () => {},
        ),
        auditLog: entity(
            z
                .object({
                    ...{ id: own("auditLog"), action: text, entity: text.nullable(), entityId: text.nullable() },
                    ...{
                        metadata: z.json().transform((value) => jsonOrNull(translated(value, ids))),
                        requestId: text.nullable(),
                        createdAt: at,
                    },
                })
                .transform((row) => ({ ...row, entityId: row.entityId && ids.named(row.entityId), imported: true })),
            (tx, rows) => tx.auditLog.createMany({ data: inChurch(rows) }),
        ),
    } satisfies Record<string, Entity>;
    return { entities: entities as Record<string, Entity>, unsentInvitations: () => inChurch([...unsent.values()]) };
}

/** The Person, under their new id, whose photo a part is; null when the part is no photo. */
function personOfPhoto({ name }: ExportPart, ids: NewIds) {
    if (!name.startsWith(PHOTOS)) return null;
    const personId = ids.get("persons", name.slice(PHOTOS.length));
    if (!personId) throw new UnusableExportError("A photo is of no one in the file");
    return personId;
}

/** A photo's bytes, never more than a photo may have. */
async function photoBytes(part: ExportPart) {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of part.content) {
        size += chunk.byteLength;
        if (size > AVATAR_MAX_BYTES) throw new UnusableExportError("A photo is too large");
        chunks.push(chunk);
    }
    return new Uint8Array(Buffer.concat(chunks));
}

/** Every row of an entity's part as this Instance would create it, in batches. */
async function* batches(part: ExportPart, { read }: Entity): AsyncGenerator<unknown[]> {
    let batch: unknown[] = [];
    for await (const row of wellFormedRows(part)) {
        const result = readRow(part, read, row);
        batch.push(result);
        if (batch.length < BATCH_SIZE) continue;
        yield batch;
        batch = [];
    }
    if (batch.length) yield batch;
}

async function* wellFormedRows(part: ExportPart) {
    try {
        yield* readRows(part);
    } catch (error) {
        // Its message quotes the row, and with it someone's data
        throw error instanceof SyntaxError ? new UnusableExportError(`A row of ${part.name} is not JSON`) : error;
    }
}

function readRow(part: ExportPart, read: Entity["read"], row: unknown) {
    try {
        return read(row);
    } catch (error) {
        if (!(error instanceof z.ZodError)) throw error;
        const fields = error.issues.map(({ path, code }) => `${path.join(".")} (${code})`);
        throw new UnusableExportError(`A row of ${part.name} is not valid: ${fields.join(", ")}`);
    }
}

/** The exported Church's slug, from the first rows of the file. */
export async function exportedSlug(parts: Parts): Promise<string> {
    for await (const part of parts) {
        if (part.entity !== "church") continue;
        for await (const row of wellFormedRows(part))
            return readRow(part, (value) => z.object({ slug: text }).parse(value).slug, row) as string;
    }
    throw new UnusableExportError("The file holds no Church");
}

/**
 * Reads every part to its end, so each is proven to be as it was written, and every row as this Instance would create
 * it, writing nothing. Returns the new ids its rows are to have, the Church's own included.
 */
export async function checkChurch(parts: Parts, sourceChurchId: string): Promise<{ ids: NewIds; churchId: string }> {
    const ids = new NewIds();
    const { entities } = churchEntities(ids, new Map(), { slug: "", importedAt: new Date() });
    const missing = new Set(Object.keys(entities));
    // Added after v1 launch: older v1 exports predate Person Positions and default every MinistryPerson to allPositions = true
    missing.delete("ministryPersonPositions");
    for await (const part of parts) {
        if (part.entity !== null) {
            // One this version doesn't know was added without a new format version, as safe to leave out
            const entity = entities[part.entity];
            if (!entity) continue;
            missing.delete(part.entity);
            let rows = 0;
            for await (const batch of batches(part, entity)) rows += batch.length;
            if (part.entity === "church" && rows !== 1) throw new UnusableExportError("The file doesn't hold one Church");
        } else if (personOfPhoto(part, ids)) {
            assertImage(await photoBytes(part));
        }
    }
    if (missing.size > 0) throw new UnusableExportError(`The file has no ${[...missing].join(", ")}`);
    const churchId = ids.get("church", sourceChurchId);
    if (!churchId) throw new UnusableExportError("The Church isn't the one the manifest names");
    return { ids, churchId };
}

function assertImage(bytes: Uint8Array) {
    try {
        avatarTypeOf(bytes);
    } catch {
        throw new UnusableExportError("A photo is not an image");
    }
}

/**
 * Stores the photos under keys of their own, by the new id of their Person, calling `onStored` with each key: the
 * database can't take them back if the import fails.
 */
export async function storePhotos(parts: Parts, ids: NewIds, onStored: (key: string) => void): Promise<Map<string, string>> {
    const keys = new Map<string, string>();
    for await (const part of parts) {
        const personId = part.entity === null && personOfPhoto(part, ids);
        if (!personId) continue;
        const key = await storePhotoFile(await photoBytes(part));
        onStored(key);
        keys.set(personId, key);
    }
    return keys;
}

/** Writes every row of the Church, deactivated, its people's Invitations not sent. The photos, the last parts, were stored already. */
export async function writeChurch(
    tx: Tx,
    parts: Parts,
    { ids, photoKeys, ...arriving }: ArrivingChurch & { ids: NewIds; photoKeys: ReadonlyMap<string, string> },
): Promise<void> {
    const { entities, unsentInvitations } = churchEntities(ids, photoKeys, arriving);
    for await (const part of parts) {
        if (part.entity === null) break;
        const entity = entities[part.entity];
        if (!entity) continue;
        for await (const batch of batches(part, entity)) {
            // eslint-disable-next-line advenia/no-query-in-loop -- one statement per batch of rows, not per row
            await entity.write(tx, batch);
        }
    }
    await tx.invitation.createMany({ data: unsentInvitations() });
}
