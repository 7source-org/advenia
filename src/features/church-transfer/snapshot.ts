// What a Church export holds, read inside the transaction that gives it one instant of the Church.
import { Readable } from "node:stream";
import type { Prisma } from "@prisma/client";
import { storedAvatarKey } from "@/features/avatars/service";
import { effectiveIdentities, invitationState } from "@/features/persons/service";
import { type ExportPartSource, ExportSourceChangedError } from "@/lib/church-export-format";
import { fileExists, getFile } from "@/lib/storage";

type Tx = Prisma.TransactionClient;

/** Rows read at a time: an entity is never whole in memory. */
const PAGE_SIZE = 500;

/** What reads one page of an entity's rows. */
type ReadPage<Where, Row> = (page: { where: Where; orderBy: { id: "asc" }; take: number }) => Promise<Row[]>;

/** Every row a query finds, page by page in id order (the same order however many times it is read). */
async function* allRows<Where extends object, Row extends { id: string }>(where: Where, read: ReadPage<Where, Row>): AsyncGenerator<Row[]> {
    for (let after: string | undefined; ;) {
        const rows = await read({
            where: { ...where, ...(after !== undefined && { id: { gt: after } }) },
            orderBy: { id: "asc" },
            take: PAGE_SIZE,
        });
        if (rows.length) yield rows;
        if (rows.length < PAGE_SIZE) return;
        after = rows.at(-1)!.id;
    }
}

/** An entity's part: every row the query finds, a page at a time through `toRows` when it needs more than it holds. */
function entity<Where extends object, Row extends { id: string }>(
    name: string,
    where: Where,
    read: ReadPage<Where, Row>,
    toRows: (rows: Row[]) => object[] | Promise<object[]> = (rows) => rows,
): ExportPartSource {
    return {
        entity: name,
        async *rows() {
            for await (const page of allRows(where, read)) yield* await toRows(page);
        },
    };
}

const dates = { createdAt: true, updatedAt: true } as const;

const churchColumns = {
    id: true,
    name: true,
    slug: true,
    timeZone: true,
    country: true,
    defaultLanguage: true,
    requireConsent: true,
    retentionMonths: true,
    confirmationDeadlineDays: true,
    reminderDays: true,
    dataProtectionContactName: true,
    dataProtectionContactEmail: true,
    dataProtectionContactPhone: true,
    ...dates,
} satisfies Prisma.ChurchSelect;

/** Without the name, e-mail and language, which are the effective identity's (`personRows`). */
const personColumns = {
    id: true,
    userId: true,
    phone: true,
    birthDate: true,
    receiveReminders: true,
    receiveEmail: true,
    receiveWhatsApp: true,
    ...dates,
    invitation: { select: { declinedAt: true, expiresAt: true } },
} satisfies Prisma.PersonSelect;

/** Without the Consent nonces and batch, the retention warning's internals and the last use. */
const linkColumns = {
    id: true,
    personId: true,
    active: true,
    deactivatedAt: true,
    deactivationCause: true,
    guardianName: true,
    guardianPhone: true,
    guardianEmail: true,
    whatsAppToMinor: true,
    whatsAppToGuardian: true,
    consentState: true,
    consentDate: true,
    consentVersion: true,
    consentLanguage: true,
    consentGivenBy: true,
    consentChannel: true,
    consentRecipient: true,
    consentSentAt: true,
    consentExpiresAt: true,
    churchAdministrator: true,
    churchOffice: true,
    notes: true,
    guest: true,
    guestFrom: true,
    ...dates,
} satisfies Prisma.LinkSelect;

/**
 * Each Person as the Church sees them, under their effective identity (ADR 0005), with the marks that they had a login
 * or a pending Invitation, and never the login's id.
 */
async function personRows(tx: Tx, rows: Prisma.PersonGetPayload<{ select: typeof personColumns }>[]) {
    const identities = await effectiveIdentities(
        rows.map(({ id }) => id),
        tx,
    );
    return rows.map(({ userId, invitation, ...person }) => {
        const { name, email, language } = identities.get(person.id)!;
        return {
            ...person,
            ...{ name, email, language },
            hadLogin: userId !== null,
            hadInvitation: invitation !== null && invitationState(invitation) === "pending",
        };
    });
}

/**
 * The photos the Church sees: a login's avatar kept here, or the Person's own. One whose file is gone from storage is
 * left out, as the screens show it: it must not keep a Church from moving. So is a social sign-in's picture, which lives
 * on the provider's site.
 */
async function photos(tx: Tx, churchId: string): Promise<ExportPartSource[]> {
    const parts: ExportPartSource[] = [];
    const people = allRows({ links: { some: { churchId } } }, (page) =>
        tx.person.findMany({ ...page, select: { id: true, photoKey: true } }),
    );
    for await (const page of people) {
        const photoKeys = new Map(page.map(({ id, photoKey }) => [id, photoKey]));
        // eslint-disable-next-line advenia/no-query-in-loop -- one read per page of people, not per Person
        const identities = await effectiveIdentities([...photoKeys.keys()], tx);
        for (const { personId, userId, photo } of identities.values()) {
            const key = userId ? storedAvatarKey(userId, photo) : photoKeys.get(personId);
            if (key && (await fileExists(key))) parts.push({ name: `photos/${personId}`, content: () => storedFile(key) });
        }
    }
    return parts;
}

async function* storedFile(key: string) {
    const file = await getFile(key);
    if (!file) throw new ExportSourceChangedError("A photo was removed while the Church was exported");
    yield* Readable.fromWeb(file.body as import("node:stream/web").ReadableStream) as AsyncIterable<Uint8Array>;
}

/**
 * Every part of the Church's export, in the file's order; each is read only when written. The columns are named one by
 * one: a new one is exported by decision (`service.db.test.ts` fails until it is exported or listed as left out).
 *
 * adr-0004: allow-deleted — a Church moves with its whole history, its logically deleted rows with their `deletedAt`.
 */
export async function churchParts(tx: Tx, churchId: string): Promise<ExportPartSource[]> {
    const inMinistry = { ministry: { churchId } };
    const inSeries = { series: { churchId } };
    const inLink = { link: { churchId } };
    return [
        entity("church", { id: churchId }, (page) => tx.church.findMany({ ...page, select: churchColumns })),
        entity(
            "persons",
            { links: { some: { churchId } } },
            (page) => tx.person.findMany({ ...page, select: personColumns }),
            (rows) => personRows(tx, rows),
        ),
        entity("links", { churchId }, (page) => tx.link.findMany({ ...page, select: linkColumns })),
        entity("whatsAppAuthorizations", inLink, (page) =>
            tx.whatsAppAuthorization.findMany({
                ...page,
                select: {
                    ...{ id: true, linkId: true, recipient: true, phone: true, grantedBy: true, authorizedAt: true, source: true },
                    ...dates,
                },
            }),
        ),
        entity("ministries", { churchId }, (page) =>
            tx.ministry.findMany({
                ...page,
                select: {
                    ...{ id: true, name: true, nameKey: true, description: true, icon: true, color: true, note: true, deletedAt: true },
                    ...dates,
                },
            }),
        ),
        entity("ministryLeaders", inMinistry, (page) =>
            tx.ministryLeader.findMany({ ...page, select: { id: true, ministryId: true, linkId: true, deletedAt: true, ...dates } }),
        ),
        entity("ministryPeople", inMinistry, (page) =>
            tx.ministryPerson.findMany({
                ...page,
                select: { id: true, ministryId: true, linkId: true, allPositions: true, deletedAt: true, ...dates },
            }),
        ),
        entity("positions", inMinistry, (page) =>
            tx.position.findMany({
                ...page,
                select: { id: true, ministryId: true, name: true, nameKey: true, defaultCoverage: true, archivedAt: true, ...dates },
            }),
        ),
        entity("ministryPersonPositions", { ministryPerson: inMinistry }, (page) =>
            tx.ministryPersonPosition.findMany({
                ...page,
                select: { id: true, ministryPersonId: true, positionId: true, createdAt: true },
            }),
        ),
        entity("serviceSeries", { churchId }, (page) =>
            tx.serviceSeries.findMany({
                ...page,
                select: {
                    ...{ id: true, name: true, weekday: true, effectiveStartDate: true, startTime: true, endTime: true },
                    ...{ endsNextDay: true, deletedAt: true, ...dates },
                },
            }),
        ),
        entity("serviceSeriesRevisions", inSeries, (page) =>
            tx.serviceSeriesRevision.findMany({
                ...page,
                select: {
                    ...{ id: true, seriesId: true, effectiveDate: true, name: true, weekday: true, startTime: true, endTime: true },
                    ...{ endsNextDay: true, deletedAt: true, ...dates },
                },
            }),
        ),
        entity("serviceSeriesPauses", inSeries, (page) =>
            tx.serviceSeriesPause.findMany({
                ...page,
                select: { id: true, seriesId: true, startDate: true, endDate: true, deletedAt: true, ...dates },
            }),
        ),
        entity("serviceSeriesPositions", inSeries, (page) =>
            tx.serviceSeriesPosition.findMany({
                ...page,
                select: {
                    ...{ id: true, seriesId: true, revisionId: true, revisionKey: true, ministryId: true, positionId: true },
                    ...{ positionKey: true, coverageOverride: true, needsReview: true, deletedAt: true, ...dates },
                },
            }),
        ),
        entity("services", { churchId }, (page) =>
            tx.service.findMany({
                ...page,
                select: {
                    ...{ id: true, seriesId: true, originalWeek: true, exceptionFields: true, name: true, localDate: true },
                    ...{ startTime: true, endTime: true, endsNextDay: true, timeZone: true, startsAt: true, endsAt: true },
                    ...{ startOffsets: true, endOffsets: true, timeRulesVersion: true, timeRulesWrittenAt: true },
                    ...{ startReviewUntil: true, endTimeOutOfOrder: true, startOffsetChosen: true, endOffsetChosen: true },
                    ...{ cancelledAt: true, pausedAt: true, deletedAt: true, ...dates },
                },
            }),
        ),
        entity("servicePositions", { service: { churchId } }, (page) =>
            tx.servicePosition.findMany({
                ...page,
                select: {
                    ...{ id: true, serviceId: true, ministryId: true, positionId: true, positionKey: true, coverage: true },
                    ...{ coverageOverride: true, coverageSource: true, needsReview: true, deletedAt: true, ...dates },
                },
            }),
        ),
        entity("schedules", { service: { churchId } }, (page) =>
            tx.schedule.findMany({
                ...page,
                select: {
                    ...{ id: true, serviceId: true, ministryId: true, status: true, targetOverrides: true, publishedPositions: true },
                    ...{ publishedFromFingerprint: true, publishedAt: true, requiresPublicationVersion: true, publishedById: true },
                    ...{ confirmationDeadlineDate: true, pendingRescheduleFrom: true, deletedAt: true, ...dates },
                },
            }),
        ),
        entity("assignments", { schedule: { service: { churchId } } }, (page) =>
            tx.assignment.findMany({
                ...page,
                select: {
                    ...{ id: true, scheduleId: true, linkId: true, positionId: true, status: true, respondedAt: true },
                    ...{ declinedPositionName: true, deletedAt: true, ...dates },
                },
            }),
        ),
        entity("swapRequests", { churchId }, (page) =>
            tx.swapRequest.findMany({
                ...page,
                select: {
                    ...{ id: true, ministryId: true, kind: true, status: true, voidReason: true },
                    ...{ requesterLinkId: true, recipientLinkId: true, requesterAssignmentId: true, targetAssignmentId: true },
                    ...{ resultRequesterAssignmentId: true, resultRecipientAssignmentId: true, reason: true, resolvedAt: true, ...dates },
                },
            }),
        ),
        // Only those the Church recorded: a person's own are theirs, across Churches
        entity("unavailabilities", inLink, (page) =>
            tx.unavailability.findMany({
                ...page,
                select: {
                    ...{ id: true, linkId: true, kind: true, startDate: true, endDate: true, weekday: true },
                    ...{ startTime: true, endTime: true, reason: true, ...dates },
                },
            }),
        ),
        entity("privacyNoticeDraft", { churchId }, (page) =>
            tx.privacyNoticeDraft.findMany({
                ...page,
                select: { id: true, texts: true, readyTextId: true, readyTextVersion: true, retentionMonths: true, ...dates },
            }),
        ),
        entity("privacyNoticeVersions", { churchId }, (page) =>
            tx.privacyNoticeVersion.findMany({
                ...page,
                select: {
                    ...{ id: true, number: true, publishedById: true, summary: true, texts: true },
                    ...{ retentionMonths: true, fromReadyText: true, publishedAt: true },
                },
            }),
        ),
        entity(
            "invitations",
            { churchId },
            (page) =>
                tx.invitation.findMany({
                    ...page,
                    select: {
                        ...{ id: true, personId: true, inviterId: true, asChurchAdministrator: true },
                        ...{ sentAt: true, expiresAt: true, declinedAt: true, ...dates },
                        inviter: { select: { links: { where: { churchId }, select: { id: true } } } },
                    },
                }),
            // Someone who invited and has since been removed from the Church isn't in the file
            (rows) => rows.map(({ inviter, ...row }) => ({ ...row, inviterId: inviter?.links.length ? row.inviterId : null })),
        ),
        entity("auditLog", { churchId }, (page) =>
            tx.auditLog.findMany({
                ...page,
                select: {
                    ...{ id: true, action: true, userId: true, entity: true, entityId: true },
                    ...{ metadata: true, requestId: true, createdAt: true },
                },
            }),
        ),
        ...(await photos(tx, churchId)),
    ];
}
