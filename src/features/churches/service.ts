import { closeAssistant } from "@/features/assistant/lifecycle";
import { connectedEvolutionInstances, evolutionName, whatsAppSummary } from "@/features/whatsapp/evolution-settings";
import { metaAvailable, readMetaSettings } from "@/features/whatsapp/meta-settings";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaOrderBy, toPrismaPage } from "@/lib/api/pagination";
import { audit, auditOnce } from "@/lib/audit";
import { MINISTRY_CATALOG_KEYS } from "@/features/ministries/schemas";
import { addCatalogMinistries } from "@/features/ministries/service";
import { type FirstAdministrator, emailOf, phoneOf, queueInvitationEmail, registerFirstAdministrator } from "@/features/persons/service";
import { inviteImportedAdministrators } from "@/features/persons/unsent-invitations";
import type { DataProtectionContact, DataProtectionContactInput } from "@/features/privacy/schemas";
import { contactColumns, contactFromColumns } from "@/features/privacy/contact";
import { applyRetentionPeriod, afterRemoval, needsOwnConsent, removeChurchLinks } from "@/features/privacy/service";
import { lockServicePlanning } from "@/features/services/plan";
import type { Service } from "@/features/services/schemas";
import { updateInheritedServiceTimeZones } from "@/features/services/service";
import { notStartedServiceWhere, voidSwapsForAwaitingConsentInChurch } from "@/features/swaps/void";
import { type Actor, sessionActor } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
import { type ChurchRole, can, churchRolesOf } from "@/lib/auth/permissions";
import { db, isUniqueViolation, notDeleted } from "@/lib/db";
import { emitEvent, emitEvents } from "@/lib/webhooks";
import {
    type Church,
    type ChurchListItem,
    type CreateChurchInput,
    type DeleteChurchInput,
    type ListChurchesQuery,
    type MyChurchContext,
    type MyChurchContextsQuery,
    type UpdateChurchInput,
    churchSchema,
    awaitsFirstActivation,
} from "./schemas";
import { isReservedSlug, isValidSlug } from "./slug";

// Business rules of the churches feature. Called by the UI (server components/actions) and by the API
// (src/app/api/v1/churches) — never duplicate this logic in either of them.

const churchSelect = {
    id: true,
    name: true,
    slug: true,
    timeZone: true,
    country: true,
    defaultLanguage: true,
    active: true,
    requireConsent: true,
    retentionMonths: true,
    confirmationDeadlineDays: true,
    reminderDays: true,
    dataProtectionContactName: true,
    dataProtectionContactEmail: true,
    dataProtectionContactPhone: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.ChurchSelect;

type ChurchRow = Prisma.ChurchGetPayload<{ select: typeof churchSelect }>;

const slugTaken = () => ApiError.conflict("Another Church already has this slug", "CHURCH_SLUG_TAKEN");

// The database stores the language as text: anything outside the shipped locales is a bug, not data to pass on
const toChurch = ({ dataProtectionContactName, dataProtectionContactEmail, dataProtectionContactPhone, ...row }: ChurchRow): Church => ({
    ...row,
    retentionMonths: churchSchema.shape.retentionMonths.parse(row.retentionMonths),
    defaultLanguage: churchSchema.shape.defaultLanguage.parse(row.defaultLanguage),
    dataProtectionContact: contactFromColumns({ dataProtectionContactName, dataProtectionContactEmail, dataProtectionContactPhone }),
});

/** The contact as stored: the e-mail lowercased, the phone in E.164 read against the Church's country. */
const contactOf = (input: DataProtectionContactInput, country: string): DataProtectionContact => ({
    name: input.name.trim(),
    // The contract requires both: never blank here
    email: emailOf(input.email) ?? "",
    phone: phoneOf(input.phone, country),
});

const changedContactFields = (next: DataProtectionContact, current: DataProtectionContact | null) =>
    (["name", "email", "phone"] as const).filter((field) => next[field] !== current?.[field]);

const churchNotFound = () => ApiError.notFound("Church not found", "CHURCH_NOT_FOUND");

/** The actor's active Links (whether their Church is active is filtered where it matters). */
const activeLinkOf = (actor: Actor): Prisma.LinkWhereInput => ({ person: { userId: actor.userId }, active: true });

/** What a Link's Church roles come from: the administrator role and whether it leads a Ministry (not deleted). */
const standingSelect = {
    churchAdministrator: true,
    ministryLeaders: { where: { ...notDeleted, ministry: notDeleted }, select: { id: true }, take: 1 },
} satisfies Prisma.LinkSelect;

const standingOf = ({ churchAdministrator, ministryLeaders }: Prisma.LinkGetPayload<{ select: typeof standingSelect }>) => ({
    churchAdministrator,
    ministryLeader: ministryLeaders.length > 0,
});

/**
 * Churches the actor can see: every one not deleted (inactive included) for an Instance administrator; otherwise the
 * active Churches where they hold an active Link.
 */
const visibleChurches = (actor: Actor): Prisma.ChurchWhereInput =>
    can(actor, "churches:manage") ? notDeleted : { ...notDeleted, active: true, links: { some: activeLinkOf(actor) } };

// ── Church context ───────────────────────────────────────────────────────────

/** The Church of a request and the actor's standing in it: what every Church-scoped page, action and route starts from. */
export type ChurchContext = {
    church: Church;
    actor: Actor;
    /** The actor's active Link in this Church (null: not linked — only an Instance administrator gets that far) */
    link: { id: string; personId: string; churchAdministrator: boolean } | null;
    /** Checked with `can(context, "church:...")` / `authorize(context, ...)` (src/lib/auth/permissions.ts) */
    churchRoles: readonly ChurchRole[];
};

/**
 * Resolves the Church of a UI path (`slug`) or an API route (`id`) for the actor. A Church out of reach (not linked,
 * inactive Link or inactive Church, unless the actor is an Instance administrator) is "not found", never
 * "forbidden", so its existence doesn't leak.
 */
export async function resolveChurchContext(
    actor: Actor,
    where: { slug: string } | { id: string },
    client: Prisma.TransactionClient = db,
): Promise<ChurchContext> {
    const row = await client.church.findFirst({
        where: { ...where, ...visibleChurches(actor) },
        select: { ...churchSelect, links: { where: activeLinkOf(actor), select: { id: true, personId: true, ...standingSelect } } },
    });
    if (!row) throw churchNotFound();

    const { links, ...church } = row;
    // An inactive Church hides even an active Link: only the Instance administrator's own role reaches it then
    const found = church.active ? links[0] : undefined;
    const standing = found ? standingOf(found) : null;
    const link = found ? { id: found.id, personId: found.personId, churchAdministrator: found.churchAdministrator } : null;
    return { church: toChurch(church), actor, link, churchRoles: churchRolesOf(standing, actor) };
}

/**
 * The Church roles held in an active Church by the People with these numbers (E.164), by number: none for a number that
 * names no Person, or more than one, or one without an active Link there. The assistant reads them to know who may see
 * what it would post in a WhatsApp group; no Instance role counts there.
 */
export async function churchRolesByPhone(churchId: string, phones: string[]): Promise<Map<string, ChurchRole[]>> {
    const people = await db.person.findMany({
        where: { phone: { in: phones } },
        select: {
            phone: true,
            links: { where: { churchId, active: true, church: { ...notDeleted, active: true } }, select: standingSelect },
        },
    });
    const roles = new Map<string, ChurchRole[]>();
    for (const phone of phones) {
        const named = people.filter((p) => p.phone === phone);
        const link = named.length === 1 ? named[0]!.links[0] : undefined;
        if (link) roles.set(phone, churchRolesOf(standingOf(link), { role: "user" }));
    }
    return roles;
}

/** The Church as the login who asked for a job sees it when the job runs: null once either is out of reach. */
export async function churchContextOfAsker({ churchId, userId }: { churchId: string; userId: string }): Promise<ChurchContext | null> {
    const login = await db.user.findUnique({ where: { id: userId }, select: { id: true, role: true } });
    if (!login) return null;
    try {
        return await resolveChurchContext(sessionActor(login), { id: churchId });
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
    }
}

export async function getChurch(actor: Actor, id: string): Promise<Church> {
    return (await resolveChurchContext(actor, { id })).church;
}

// ── Lists ────────────────────────────────────────────────────────────────────

export async function listChurches(actor: Actor, query: ListChurchesQuery): Promise<Paginated<ChurchListItem>> {
    const where: Prisma.ChurchWhereInput = {
        ...visibleChurches(actor),
        ...(query.search && {
            OR: [{ name: { contains: query.search, mode: "insensitive" } }, { slug: { contains: query.search, mode: "insensitive" } }],
        }),
    };
    const isInstanceAdministrator = can(actor, "churches:manage");
    const [rows, total] = await Promise.all([
        db.church.findMany({
            where,
            select: { ...churchSelect, whatsappProvider: true, importedAt: true, importActivatedAt: true },
            orderBy: toPrismaOrderBy(query.sort),
            ...toPrismaPage(query),
        }),
        db.church.count({ where }),
    ]);

    const connections =
        isInstanceAdministrator && rows.some(({ whatsappProvider }) => whatsappProvider === "evolution")
            ? connectedEvolutionInstances()
            : Promise.resolve(null);
    const churchIds = rows.map((row) => row.id);
    const linkCounts =
        churchIds.length > 0
            ? await db.link.groupBy({
                  by: ["churchId", "churchAdministrator"],
                  where: { churchId: { in: churchIds }, active: true },
                  _count: { _all: true },
              })
            : [];
    const activePersonsByChurch = new Map<string, number>();
    const administratorsByChurch = new Map<string, number>();
    for (const entry of linkCounts) {
        activePersonsByChurch.set(entry.churchId, (activePersonsByChurch.get(entry.churchId) ?? 0) + entry._count._all);
        if (entry.churchAdministrator) {
            administratorsByChurch.set(entry.churchId, (administratorsByChurch.get(entry.churchId) ?? 0) + entry._count._all);
        }
    }

    const [connected, meta] = await Promise.all([connections, isInstanceAdministrator ? readMetaSettings() : null]);
    return {
        data: rows.map(({ whatsappProvider, importedAt, importActivatedAt, ...row }) => ({
            ...toChurch(row),
            importedAt,
            importActivatedAt,
            activePersonCount: activePersonsByChurch.get(row.id) ?? 0,
            administratorCount: administratorsByChurch.get(row.id) ?? 0,
            ...(isInstanceAdministrator && {
                whatsApp: whatsAppSummary(
                    { whatsappProvider, evolutionConnected: connected?.has(evolutionName(row.id)) ?? false },
                    whatsappProvider === "meta" ? !!meta && metaAvailable(meta) : connected !== null,
                ),
            }),
        })),
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}

/** The actor's own Churches (active Link, active Church) — an Instance administrator's too, never every Church. */
export async function listMyChurchContexts(actor: Actor, query: MyChurchContextsQuery): Promise<Paginated<MyChurchContext>> {
    const where: Prisma.ChurchWhereInput = { ...notDeleted, active: true, links: { some: activeLinkOf(actor) } };
    const [rows, total] = await Promise.all([
        db.church.findMany({
            where,
            select: {
                ...churchSelect,
                links: {
                    where: activeLinkOf(actor),
                    select: {
                        id: true,
                        ...standingSelect,
                        lastUsedAt: true,
                        guardianName: true,
                        consentState: true,
                        consentGivenBy: true,
                    },
                },
            },
            orderBy: toPrismaOrderBy(query.sort),
            ...toPrismaPage(query),
        }),
        db.church.count({ where }),
    ]);

    const now = new Date();
    const linkIds = rows.flatMap((row) => (row.links[0] ? [row.links[0].id] : []));
    // Own Consent prompt is strictly session-only; suppress for API keys while keeping Assignments and Swaps
    const consentCandidateChurchIds =
        actor.via === "session"
            ? rows.flatMap((row) => {
                  const link = row.links[0];
                  return link && needsOwnConsent({ active: true, ...link }) ? [row.id] : [];
              })
            : [];

    const notStartedService = notStartedServiceWhere(now);

    const [pendingAssignments, receivedSwaps, publishedNotices] =
        linkIds.length > 0
            ? await Promise.all([
                  // Condition 1: upcoming published Assignment needing response (resolved, non-cancelled, not yet ended)
                  db.assignment.findMany({
                      where: {
                          ...notDeleted,
                          linkId: { in: linkIds },
                          status: "pending",
                          schedule: {
                              ...notDeleted,
                              status: "published",
                              ministry: notDeleted,
                              service: {
                                  ...notDeleted,
                                  pausedAt: null,
                                  cancelledAt: null,
                                  startsAt: { not: null },
                                  endsAt: { gt: now },
                              },
                          },
                      },
                      select: { linkId: true },
                      distinct: ["linkId"],
                  }),
                  // Condition 2: received Pending Swap/Handover whose involved Service(s) have not started yet (read-only)
                  db.swapRequest.findMany({
                      where: {
                          recipientLinkId: { in: linkIds },
                          status: "pending",
                          ministry: notDeleted,
                          requesterAssignment: {
                              ...notDeleted,
                              schedule: { ...notDeleted, status: "published", ministry: notDeleted, service: notStartedService },
                          },
                          OR: [
                              { targetAssignmentId: null },
                              {
                                  targetAssignment: {
                                      ...notDeleted,
                                      schedule: { ...notDeleted, status: "published", ministry: notDeleted, service: notStartedService },
                                  },
                              },
                          ],
                      },
                      select: { recipientLinkId: true },
                      distinct: ["recipientLinkId"],
                  }),
                  // Condition 3: active adult own Consent prompt (session-only, requires published Privacy notice v1)
                  consentCandidateChurchIds.length > 0
                      ? db.privacyNoticeVersion.findMany({
                            where: { churchId: { in: consentCandidateChurchIds } },
                            select: { churchId: true },
                            distinct: ["churchId"],
                        })
                      : Promise.resolve([]),
              ])
            : [[], [], []];

    const linksWithPendingAssignment = new Set(pendingAssignments.map((row) => row.linkId));
    const linksWithReceivedSwap = new Set(receivedSwaps.flatMap((row) => (row.recipientLinkId ? [row.recipientLinkId] : [])));
    const churchesWithOwnConsentPrompt = new Set(publishedNotices.map((row) => row.churchId));

    return {
        data: rows.map(({ links: [link], ...row }) => ({
            ...toChurch(row),
            ...(link ? standingOf(link) : { churchAdministrator: false, ministryLeader: false }),
            lastUsedAt: link?.lastUsedAt ?? null,
            hasPendingPersonalAction:
                (link !== undefined && (linksWithPendingAssignment.has(link.id) || linksWithReceivedSwap.has(link.id))) ||
                churchesWithOwnConsentPrompt.has(row.id),
        })),
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}

// ── Last-used Church ─────────────────────────────────────────────────────────

/**
 * Reopening the Church that is already the login's most recent doesn't rewrite its Link within this window (every page
 * opens it); switching to another Church always does, so the last one opened always wins.
 */
const LAST_USED_RESOLUTION_MS = 60_000;

/**
 * The actor opened this Church's pages: through their own Link it becomes the Church they land on next; an Instance
 * administrator without a Link is recorded in the Church's audit log instead, once per session, so the Church sees it.
 */
export async function openChurch(context: ChurchContext): Promise<void> {
    if (context.link) await markLinkUsed(context);
    else if (can(context.actor, "churches:manage")) await auditVisit(context);
}

async function markLinkUsed(context: ChurchContext) {
    const now = new Date();
    const latest = await db.link.findFirst({
        where: activeLinkOf(context.actor),
        orderBy: { lastUsedAt: { sort: "desc", nulls: "last" } },
        select: { churchId: true, lastUsedAt: true },
    });
    const alreadyLatest =
        latest?.churchId === context.church.id &&
        latest.lastUsedAt &&
        now.getTime() - latest.lastUsedAt.getTime() < LAST_USED_RESOLUTION_MS;
    if (alreadyLatest) return;
    // Raw on purpose: Prisma's @updatedAt would bump the Link's version (its ETag), and an administrator editing this
    // login's access would get 412 just because the person opened the Church
    await db.$executeRaw`
        UPDATE "link" SET "lastUsedAt" = ${now}
        WHERE "personId" = (SELECT "id" FROM "person" WHERE "userId" = ${context.actor.userId})
          AND "churchId" = ${context.church.id} AND "active" = true`;
}

async function auditVisit({ actor, church }: ChurchContext) {
    // Pages, not API calls, are visits: only a session has one to count by
    if (!actor.sessionId) return;
    // The Church's administrators read this entry: it carries a digest of the session, never its id
    const session = createHash("sha256").update(actor.sessionId).digest("hex").slice(0, 16);
    await auditOnce({ action: "church.visit", userId: actor.userId, entity: "church", entityId: church.id, churchId: church.id }, session);
}

/** Where the actor lands after signing in: their last-used reachable Church, else their first by name (null: none). */
export async function landingChurch(actor: Actor): Promise<Church | null> {
    const link = await db.link.findFirst({
        where: { ...activeLinkOf(actor), church: { ...notDeleted, active: true } },
        orderBy: [{ lastUsedAt: { sort: "desc", nulls: "last" } }, { church: { name: "asc" } }],
        select: { church: { select: churchSelect } },
    });
    return link ? toChurch(link.church) : null;
}

// The contract checks these for the UI and the API; the service holds the rule for every other caller (seed, jobs)
function assertSlugAllowed(slug: string) {
    if (!isValidSlug(slug)) {
        throw ApiError.badRequest("The slug must be 3-63 lowercase letters, digits and single hyphens", "CHURCH_SLUG_INVALID");
    }
    if (isReservedSlug(slug)) throw ApiError.badRequest("This slug is one of the app's own paths", "CHURCH_SLUG_RESERVED");
}

/** Whether another Church has this slug. The unique index decides in the end: this is for telling so beforehand. */
export const isSlugInUse = async (slug: string, client: Prisma.TransactionClient = db) =>
    (await client.church.findFirst({ where: { slug, ...notDeleted }, select: { id: true } })) !== null;

// ── Creation ─────────────────────────────────────────────────────────────────

/**
 * Creates a Church (Instance administrator only) with its first Church administrator, named by e-mail: registered as a
 * Person of the Church and invited "as Church administrator" (`registerFirstAdministrator`), or, for the Instance
 * administrator's own e-mail, linked at once with the role. The Invitation's e-mail goes once the Church exists.
 */
export async function createChurch(actor: Actor, input: CreateChurchInput): Promise<Church> {
    authorize(actor, "churches:manage");
    const { administratorEmail, administratorName, defaultMinistries = MINISTRY_CATALOG_KEYS, ...settings } = input;
    assertSlugAllowed(settings.slug);
    // Checked first, so a taken slug spends none of the invitations' budget (the unique index still decides)
    if (await isSlugInUse(settings.slug)) throw slugTaken();

    let created: { context: ChurchContext; administrator: FirstAdministrator };
    try {
        created = await db.$transaction(async (tx) => {
            const church = toChurch(await tx.church.create({ data: settings, select: churchSelect }));
            const context: ChurchContext = { church, actor, link: null, churchRoles: churchRolesOf(null, actor) };
            const administrator = await registerFirstAdministrator(tx, context, { email: administratorEmail, name: administratorName });
            // No events for them: the new Church has no webhook endpoints yet
            await addCatalogMinistries(tx, church, actor.userId, defaultMinistries);
            await audit(
                {
                    action: "church.create",
                    userId: actor.userId,
                    entity: "church",
                    entityId: church.id,
                    metadata: {
                        slug: church.slug,
                        administratorPersonId: administrator.personId,
                        invited: administrator.invitationToken !== null,
                    },
                },
                tx,
            );
            return { context, administrator };
        });
    } catch (error) {
        throw isUniqueViolation(error) ? slugTaken() : error;
    }

    const { context, administrator } = created;
    if (administrator.invitationToken) await queueInvitationEmail(context, administrator.personId, administrator.invitationToken);
    return context.church;
}

// ── Settings ─────────────────────────────────────────────────────────────────

/**
 * Changes a Church's settings (name, time zone, country, default language, the Data protection contact: its Church
 * administrators) and/or its slug (the Instance administrator only; old links are not redirected). The contact is
 * replaced whole and audited on its own, by field names (`church.dataProtectionContact.update`): it is personal data.
 * The first activation of an imported Church invites those who were its Church administrators.
 * `expectedUpdatedAt` (from If-Match) makes it fail with 412 when someone else changed the Church meanwhile.
 */
export async function updateChurch(actor: Actor, id: string, input: UpdateChurchInput, expectedUpdatedAt?: Date): Promise<Church> {
    const context = await resolveChurchContext(actor, { id });
    authorize(context, "church:settings");
    const { slug, active, dataProtectionContact, ...sent } = input;
    const settings = Object.fromEntries(Object.entries(sent).filter(([, value]) => value !== undefined)) as typeof sent;
    if (Object.keys(settings).length > 0 || dataProtectionContact !== undefined) authorize(context, "church:administer");
    // Read against the country it is saved with, when that changes too
    const contact = dataProtectionContact && contactOf(dataProtectionContact, settings.country ?? context.church.country);
    const contactFields = contact ? changedContactFields(contact, context.church.dataProtectionContact) : [];
    const contactChange = contact && contactFields.length > 0 ? contactColumns(contact) : undefined;
    // Sending the slug or state it already has (e.g. a whole GET body back) changes nothing, so it needs no permission
    const slugChanges = slug !== undefined && slug !== context.church.slug;
    const activeChanges = active !== undefined && active !== context.church.active;
    // Its address and whether it is in service are the Instance administrator's
    if (slugChanges || activeChanges) authorize(actor, "churches:manage");
    if (slugChanges) assertSlugAllowed(slug);
    const settingsChange = Object.keys(settings).length > 0 || contactFields.length > 0;
    if (!settingsChange && !slugChanges && !activeChanges) return context.church;

    let services: Service[];
    try {
        services = await db.$transaction(
            async (tx) => {
                if (settings.timeZone !== undefined) await lockServicePlanning(tx, id);
                await tx.$queryRaw`SELECT "id" FROM "church" WHERE "id" = ${id} FOR UPDATE`;
                const previous = await tx.church.findFirstOrThrow({
                    where: { id, ...notDeleted },
                    select: {
                        ...{ retentionMonths: true, timeZone: true, requireConsent: true },
                        ...{ active: true, importedAt: true, importActivatedAt: true },
                    },
                });
                // An imported Church arrives without administrators: those it had are invited when it is first activated
                const firstActivation = activeChanges && active && !previous.active && awaitsFirstActivation(previous);
                const { count } = await tx.church.updateMany({
                    where: { id, ...notDeleted, ...(expectedUpdatedAt && { updatedAt: expectedUpdatedAt }) },
                    data: {
                        ...settings,
                        ...contactChange,
                        ...(slugChanges && { slug }),
                        ...(activeChanges && { active }),
                        ...(firstActivation && { importActivatedAt: new Date() }),
                    },
                });
                if (!count) throw ApiError.preconditionFailed();
                const entry = { userId: actor.userId, entity: "church", entityId: id };
                // The settings are the Church's own business; its address is the Instance's, like its creation
                if (Object.keys(settings).length > 0)
                    await audit({ ...entry, action: "church.update", churchId: id, metadata: settings }, tx);
                if (settings.requireConsent !== undefined && settings.requireConsent !== previous.requireConsent) {
                    if (settings.requireConsent) {
                        await voidSwapsForAwaitingConsentInChurch(tx, id, { userId: actor.userId });
                        const awaiting = await tx.link.findMany({
                            where: { churchId: id, consentState: { in: ["notRequested", "pending"] } },
                            select: { id: true },
                        });
                        await closeAssistant(
                            tx,
                            awaiting.map((link) => link.id),
                            id,
                        );
                    }
                    await audit(
                        {
                            ...entry,
                            action: "church.requireConsent.update",
                            churchId: id,
                            metadata: { requireConsent: settings.requireConsent },
                        },
                        tx,
                    );
                }
                if (settings.retentionMonths !== undefined && settings.retentionMonths !== previous.retentionMonths) {
                    await applyRetentionPeriod(tx, id, settings.retentionMonths, previous.retentionMonths);
                    await audit(
                        {
                            ...entry,
                            action: "church.retention.update",
                            churchId: id,
                            metadata: { old: previous.retentionMonths, new: settings.retentionMonths },
                        },
                        tx,
                    );
                }
                // Personal data: which fields changed, never their values (the entry outlives whoever the contact was)
                if (contactFields.length > 0) {
                    await audit(
                        { ...entry, action: "church.dataProtectionContact.update", churchId: id, metadata: { fields: contactFields } },
                        tx,
                    );
                }
                if (slugChanges) {
                    await audit({ ...entry, action: "church.slug-change", metadata: { slug, previousSlug: context.church.slug } }, tx);
                }
                // Like its creation, a Church's being in service is the Instance's business (its people can't see it then)
                if (activeChanges) await audit({ ...entry, action: active ? "church.reactivate" : "church.deactivate" }, tx);
                if (firstActivation) await inviteImportedAdministrators(tx, context);
                return settings.timeZone !== undefined && settings.timeZone !== previous.timeZone
                    ? updateInheritedServiceTimeZones(tx, id, settings.timeZone, actor.userId)
                    : [];
            },
            settings.timeZone === undefined ? undefined : { timeout: 60_000 },
        );
    } catch (error) {
        throw isUniqueViolation(error) ? slugTaken() : error;
    }

    const church = await getChurch(actor, id);
    // Settings changed together with a deactivation travel only in church.deactivated's data: the Church is already
    // inactive, so church.updated is dropped (no one can change settings while reactivating: its Links are hidden then)
    if (settingsChange || slugChanges) await emitEvent({ churchId: id, type: "church.updated", data: church });
    if (activeChanges) await emitEvent({ churchId: id, type: active ? "church.reactivated" : "church.deactivated", data: church });
    await emitEvents(services.map((data) => ({ churchId: id, type: "service.updated", data })));
    return church;
}

/**
 * Deletes a Church (Instance administrator only), confirmed by its name. Logical (ADR 0004): it is gone for everyone and
 * frees its slug; its rows (Ministries, audit log, webhook endpoints...) stay, but not its people's data: every Link in
 * it is removed in the same transaction (reason `churchDeletion`, no events). An instance-level audit entry keeps its id
 * and name.
 */
export async function deleteChurch(actor: Actor, id: string, confirmation: DeleteChurchInput): Promise<void> {
    authorize(actor, "churches:manage");
    // Irreversible from the app (no restore): a leaked API key must not be able to delete a Church
    if (actor.via !== "session") throw ApiError.forbidden("Deleting a Church requires a signed-in session", "SESSION_REQUIRED");
    const { church } = await resolveChurchContext(actor, { id });
    if (confirmation.name.trim() !== church.name) {
        throw ApiError.badRequest("The name typed isn't the Church's: nothing was deleted", "CHURCH_NAME_MISMATCH");
    }
    const removals = await db.$transaction(async (tx) => {
        const { count } = await tx.church.updateMany({ where: { id, ...notDeleted }, data: { deletedAt: new Date() } });
        if (!count) throw churchNotFound();
        // Its people's data goes with it: every Link removed, in this transaction
        const removed = await removeChurchLinks(tx, id, actor.userId);
        await audit(
            {
                action: "church.delete",
                userId: actor.userId,
                entity: "church",
                entityId: id,
                metadata: { name: church.name, slug: church.slug },
            },
            tx,
        );
        return removed;
    });
    // A deleted Church delivers no events: only the photo files of its Persons without a login go
    await afterRemoval(removals, { announce: false });
}
