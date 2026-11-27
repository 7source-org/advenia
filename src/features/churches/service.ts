import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaOrderBy, toPrismaPage } from "@/lib/api/pagination";
import { audit, auditOnce } from "@/lib/audit";
import { createInvitedLogin, discardInvitedLogin, sendInvitation } from "@/features/users/service";
import { MINISTRY_CATALOG_KEYS } from "@/features/ministries/schemas";
import { addCatalogMinistries, announceEndedLeaderships, endLinkLeaderships } from "@/features/ministries/service";
import { effectiveIdentity, personIdOfLogin } from "@/features/persons/service";
import type { Actor } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
import { type ChurchRole, can, churchRolesOf } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import { emitEvent } from "@/lib/webhooks";
import type { WebhookEventType } from "@/lib/webhooks/events";
import {
    type Church,
    type ChurchListItem,
    type ChurchLogin,
    type CreateChurchInput,
    type DeleteChurchInput,
    type InviteToChurchInput,
    type ListChurchLoginsQuery,
    type ListChurchesQuery,
    type MyChurch,
    type MyLink,
    type MyChurchesQuery,
    type UpdateChurchInput,
    type UpdateChurchLoginInput,
    churchSchema,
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
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.ChurchSelect;

type ChurchRow = Prisma.ChurchGetPayload<{ select: typeof churchSelect }>;

/** The unique slug index refused the row (checked by the database, so two simultaneous requests can't both win). */
const isSlugTaken = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

const slugTaken = () => ApiError.conflict("Another Church already has this slug", "CHURCH_SLUG_TAKEN");

// The database stores the language as text: anything outside the shipped locales is a bug, not data to pass on
const toChurch = (row: ChurchRow): Church => ({ ...row, defaultLanguage: churchSchema.shape.defaultLanguage.parse(row.defaultLanguage) });

const churchNotFound = () => ApiError.notFound("Church not found", "CHURCH_NOT_FOUND");

/** The actor's active Links (whether their Church is active is filtered where it matters). */
const activeLinkOf = (actor: Actor): Prisma.LinkWhereInput => ({ person: { userId: actor.userId }, active: true });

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
export async function resolveChurchContext(actor: Actor, where: { slug: string } | { id: string }): Promise<ChurchContext> {
    const row = await db.church.findFirst({
        where: { ...where, ...visibleChurches(actor) },
        select: { ...churchSelect, links: { where: activeLinkOf(actor), select: { id: true, personId: true, churchAdministrator: true } } },
    });
    if (!row) throw churchNotFound();

    const { links, ...church } = row;
    // An inactive Church hides even an active Link: only the Instance administrator's own role reaches it then
    const link = church.active ? (links[0] ?? null) : null;
    return { church: toChurch(church), actor, link, churchRoles: churchRolesOf(link, actor) };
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
    const [rows, total] = await Promise.all([
        db.church.findMany({
            where,
            select: { ...churchSelect, _count: { select: { links: { where: { active: true, churchAdministrator: true } } } } },
            orderBy: toPrismaOrderBy(query.sort),
            ...toPrismaPage(query),
        }),
        db.church.count({ where }),
    ]);
    return {
        data: rows.map(({ _count, ...row }) => ({ ...toChurch(row), administratorCount: _count.links })),
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}

/** The actor's own Churches (active Link, active Church) — an Instance administrator's too, never every Church. */
export async function listMyChurches(actor: Actor, query: MyChurchesQuery): Promise<Paginated<MyChurch>> {
    const where: Prisma.ChurchWhereInput = { ...notDeleted, active: true, links: { some: activeLinkOf(actor) } };
    const [rows, total] = await Promise.all([
        db.church.findMany({
            where,
            select: { ...churchSelect, links: { where: activeLinkOf(actor), select: { churchAdministrator: true, lastUsedAt: true } } },
            orderBy: toPrismaOrderBy(query.sort),
            ...toPrismaPage(query),
        }),
        db.church.count({ where }),
    ]);
    return {
        data: rows.map(({ links: [link], ...row }) => ({
            ...toChurch(row),
            churchAdministrator: link?.churchAdministrator ?? false,
            lastUsedAt: link?.lastUsedAt ?? null,
        })),
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}

/**
 * Every Link of the actor, inactive ones and those of deactivated or deleted Churches too (the account export: data
 * still kept about the person, ADR 0004), with the Ministries it leads. Unpaginated: a person has one Link per Church they ever joined.
 */
export async function listMyLinks(actor: Actor): Promise<MyLink[]> {
    const links = await db.link.findMany({
        where: { person: { userId: actor.userId } },
        select: {
            churchId: true,
            churchAdministrator: true,
            active: true,
            createdAt: true,
            church: { select: { name: true } },
            ministryLeaders: {
                where: { ...notDeleted, ministry: notDeleted },
                select: { ministry: { select: { id: true, name: true } } },
                orderBy: [{ ministry: { nameKey: "asc" } }, { ministryId: "asc" }],
            },
        },
        orderBy: [{ church: { name: "asc" } }, { churchId: "asc" }],
    });
    return links.map(({ churchId, church, churchAdministrator, active, createdAt, ministryLeaders }) => ({
        churchId,
        churchName: church.name,
        churchAdministrator,
        active,
        linkedAt: createdAt,
        ledMinistries: ministryLeaders.map(({ ministry }) => ministry),
    }));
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

// ── Creation ─────────────────────────────────────────────────────────────────

/**
 * Creates a Church (Instance administrator only) with its first Church administrator: an e-mail that has a login is
 * linked at once; an unknown one gets a login and the invitation e-mail, in the Church's language.
 */
export async function createChurch(actor: Actor, input: CreateChurchInput): Promise<Church> {
    authorize(actor, "churches:manage");
    const { administratorEmail, administratorName, defaultMinistries = MINISTRY_CATALOG_KEYS, ...settings } = input;
    assertSlugAllowed(settings.slug);
    // Checked before inviting, so a taken slug never leaves an invited login behind (the unique index still decides)
    if (await db.church.findFirst({ where: { slug: settings.slug, ...notDeleted }, select: { id: true } })) throw slugTaken();

    const email = administratorEmail.toLowerCase();
    const existing = await db.user.findUnique({ where: { email }, select: { id: true } });
    const invited = existing
        ? null
        : await createInvitedLogin(actor, { email, name: administratorName || email.split("@")[0]!, role: "user" });
    const administratorId = existing?.id ?? invited!.id;

    let row: ChurchRow;
    try {
        row = await db.$transaction(async (tx) => {
            const created = await tx.church.create({ data: settings, select: churchSelect });
            const personId = await personIdOfLogin(administratorId, tx);
            await tx.link.create({ data: { personId, churchId: created.id, churchAdministrator: true } });
            // No events for them: the new Church has no webhook endpoints yet
            await addCatalogMinistries(tx, toChurch(created), actor.userId, defaultMinistries);
            await audit(
                {
                    action: "church.create",
                    userId: actor.userId,
                    entity: "church",
                    entityId: created.id,
                    metadata: { slug: created.slug, administratorId, invited: Boolean(invited) },
                },
                tx,
            );
            return created;
        });
    } catch (error) {
        // No Church, no administrator: an invited login must not outlive the failed creation (no e-mail went out yet)
        if (invited) await discardInvitedLogin(invited);
        throw isSlugTaken(error) ? slugTaken() : error;
    }

    const church = toChurch(row);
    if (invited) await sendInvitation(actor, invited, church.defaultLanguage);
    return church;
}

// ── Settings ─────────────────────────────────────────────────────────────────

/**
 * Changes a Church's settings (name, time zone, country, default language: its Church administrators) and/or its slug
 * (the Instance administrator only; old links are not redirected). `expectedUpdatedAt` (from If-Match) makes it fail
 * with 412 when someone else changed the Church meanwhile.
 */
export async function updateChurch(actor: Actor, id: string, input: UpdateChurchInput, expectedUpdatedAt?: Date): Promise<Church> {
    const context = await resolveChurchContext(actor, { id });
    authorize(context, "church:settings");
    const { slug, active, ...sent } = input;
    const settings = Object.fromEntries(Object.entries(sent).filter(([, value]) => value !== undefined)) as typeof sent;
    if (Object.keys(settings).length > 0) authorize(context, "church:administer");
    // Sending the slug or state it already has (e.g. a whole GET body back) changes nothing, so it needs no permission
    const slugChanges = slug !== undefined && slug !== context.church.slug;
    const activeChanges = active !== undefined && active !== context.church.active;
    // Its address and whether it is in service are the Instance administrator's
    if (slugChanges || activeChanges) authorize(actor, "churches:manage");
    if (slugChanges) assertSlugAllowed(slug);
    if (Object.keys(settings).length === 0 && !slugChanges && !activeChanges) return context.church;

    try {
        await db.$transaction(async (tx) => {
            const { count } = await tx.church.updateMany({
                where: { id, ...notDeleted, ...(expectedUpdatedAt && { updatedAt: expectedUpdatedAt }) },
                data: { ...settings, ...(slugChanges && { slug }), ...(activeChanges && { active }) },
            });
            if (!count) throw ApiError.preconditionFailed();
            const entry = { userId: actor.userId, entity: "church", entityId: id };
            // The settings are the Church's own business; its address is the Instance's, like its creation
            if (Object.keys(settings).length > 0) await audit({ ...entry, action: "church.update", churchId: id, metadata: settings }, tx);
            if (slugChanges) {
                await audit({ ...entry, action: "church.slug-change", metadata: { slug, previousSlug: context.church.slug } }, tx);
            }
            // Like its creation, a Church's being in service is the Instance's business (its people can't see it then)
            if (activeChanges) await audit({ ...entry, action: active ? "church.reactivate" : "church.deactivate" }, tx);
        });
    } catch (error) {
        throw isSlugTaken(error) ? slugTaken() : error;
    }

    const church = await getChurch(actor, id);
    // Settings changed together with a deactivation travel only in church.deactivated's data: the Church is already
    // inactive, so church.updated is dropped (no one can change settings while reactivating: its Links are hidden then)
    if (Object.keys(settings).length > 0 || slugChanges) await emitEvent({ churchId: id, type: "church.updated", data: church });
    if (activeChanges) await emitEvent({ churchId: id, type: active ? "church.reactivated" : "church.deactivated", data: church });
    return church;
}

/**
 * Deletes a Church (Instance administrator only), confirmed by its name. Logical (ADR 0004): it is gone for everyone and
 * frees its slug, while its rows (Links, audit log, webhook endpoints...) stay untouched; an instance-level audit entry
 * keeps its id and name.
 */
export async function deleteChurch(actor: Actor, id: string, confirmation: DeleteChurchInput): Promise<void> {
    authorize(actor, "churches:manage");
    // Irreversible from the app (no restore): a leaked API key must not be able to delete a Church
    if (actor.via !== "session") throw ApiError.forbidden("Deleting a Church requires a signed-in session", "SESSION_REQUIRED");
    const { church } = await resolveChurchContext(actor, { id });
    if (confirmation.name.trim() !== church.name) {
        throw ApiError.badRequest("The name typed isn't the Church's: nothing was deleted", "CHURCH_NAME_MISMATCH");
    }
    await db.$transaction(async (tx) => {
        const { count } = await tx.church.updateMany({ where: { id, ...notDeleted }, data: { deletedAt: new Date() } });
        if (!count) throw churchNotFound();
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
    });
}

// ── Church logins ────────────────────────────────────────────────────────────

const linkSelect = {
    id: true,
    personId: true,
    active: true,
    churchAdministrator: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.LinkSelect;
const loginSelect = { id: true, name: true, email: true, image: true } satisfies Prisma.UserSelect;

type LinkRow = Prisma.LinkGetPayload<{ select: typeof linkSelect }>;
type LoginUserRow = Prisma.UserGetPayload<{ select: typeof loginSelect }>;

const toChurchLogin = (user: LoginUserRow, link: LinkRow): ChurchLogin => ({
    ...user,
    churchAdministrator: link.churchAdministrator,
    active: link.active,
    createdAt: link.createdAt,
    updatedAt: link.updatedAt,
});

const churchLoginNotFound = () => ApiError.notFound("This login has no access to the Church", "CHURCH_LOGIN_NOT_FOUND");

/**
 * Who has access to the Church (inactive Links included), for its administrators and the Instance administrator.
 * The name of a login's Person lives on the login: the Church's login ids are read first, then paged on the logins
 * (searched by name or e-mail and sorted there, which the effective identity can't do; the list goes with the
 * Church logins screen).
 */
export async function listChurchLogins(context: ChurchContext, query: ListChurchLoginsQuery): Promise<Paginated<ChurchLogin>> {
    authorize(context, "church:logins");
    const rows = await db.link.findMany({
        where: { churchId: context.church.id, person: { userId: { not: null } } },
        select: { ...linkSelect, person: { select: { userId: true } } },
    });
    const links = new Map(rows.map(({ person, ...link }) => [person.userId!, link]));
    const where: Prisma.UserWhereInput = {
        id: { in: [...links.keys()] },
        ...(query.search && {
            OR: [{ name: { contains: query.search, mode: "insensitive" } }, { email: { contains: query.search, mode: "insensitive" } }],
        }),
    };
    const [users, total] = await Promise.all([
        db.user.findMany({ where, select: loginSelect, orderBy: toPrismaOrderBy(query.sort), ...toPrismaPage(query) }),
        db.user.count({ where }),
    ]);
    return {
        data: users.map((user) => toChurchLogin(user, links.get(user.id)!)),
        pagination: { page: query.page, pageSize: query.pageSize, total },
    };
}

/** One login's access to the Church (not found when it has no Link there). */
export async function getChurchLogin(context: ChurchContext, userId: string): Promise<ChurchLogin> {
    authorize(context, "church:logins");
    return readChurchLogin(context.church.id, userId);
}

async function readChurchLogin(churchId: string, userId: string): Promise<ChurchLogin> {
    const link = await db.link.findFirst({ where: { person: { userId }, churchId }, select: linkSelect });
    const identity = link && (await effectiveIdentity(link.personId));
    if (!link || !identity) throw churchLoginNotFound();
    return toChurchLogin({ id: userId, name: identity.name, email: identity.email!, image: identity.photo }, link);
}

/**
 * Gives an e-mail access to the Church (its administrators only): a login is linked at once (a deactivated Link is
 * reactivated, without its old role); an unknown e-mail gets a login and the invitation, in the Church's language.
 */
export async function inviteToChurch(context: ChurchContext, input: InviteToChurchInput): Promise<ChurchLogin> {
    authorize(context, "church:administer");
    const { actor, church } = context;
    const email = input.email.toLowerCase();
    const entry = { userId: actor.userId, entity: "user", churchId: church.id };

    const existing = await db.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) {
        const link = await db.link.findFirst({ where: { person: { userId: existing.id }, churchId: church.id }, select: linkSelect });
        if (link?.active) throw ApiError.conflict("This login already has access to the Church", "CHURCH_LOGIN_EXISTS");
        await db.$transaction(async (tx) => {
            if (link) await tx.link.update({ where: { id: link.id }, data: { active: true, churchAdministrator: false } });
            else await tx.link.create({ data: { personId: await personIdOfLogin(existing.id, tx), churchId: church.id } });
            await audit({ ...entry, action: link ? "church.user-reactivate" : "church.user-link", entityId: existing.id }, tx);
        });
        return announceLinked(church.id, existing.id);
    }

    const invited = await createInvitedLogin(actor, { email, name: input.name || email.split("@")[0]!, role: "user" });
    try {
        await db.$transaction(async (tx) => {
            await tx.link.create({ data: { personId: await personIdOfLogin(invited.id, tx), churchId: church.id } });
            await audit({ ...entry, action: "church.user-invite", entityId: invited.id }, tx);
        });
    } catch (error) {
        // No Link, no reason for the login to exist (no e-mail went out yet)
        await discardInvitedLogin(invited);
        throw error;
    }
    await sendInvitation(actor, invited, church.defaultLanguage);
    return announceLinked(church.id, invited.id);
}

/** A login gained access to the Church (linked, invited or reactivated): its webhooks hear of it. */
async function announceLinked(churchId: string, userId: string): Promise<ChurchLogin> {
    const login = await readChurchLogin(churchId, userId);
    await emitEvent({ churchId, type: "church.user_linked", data: login, personId: await personIdOfLogin(userId) });
    return login;
}

/**
 * Changes a login's tie to the Church. `churchAdministrator`: its administrators and the Instance administrator (who
 * may name themselves, tying them to the Church); `active`: its administrators only. Deactivating drops the role and
 * reactivating restores none (nor any Ministry leadership it ended). The Church always keeps an active administrator, whoever asks. `expectedUpdatedAt` (from
 * If-Match) makes it fail with 412 when the Link changed meanwhile.
 */
export async function updateChurchLogin(
    context: ChurchContext,
    userId: string,
    input: UpdateChurchLoginInput,
    expectedUpdatedAt?: Date,
): Promise<ChurchLogin> {
    authorize(context, "church:logins");
    const { actor, church } = context;
    const selfNaming =
        userId === actor.userId && input.churchAdministrator === true && input.active !== false && can(actor, "churches:manage");
    if (selfNaming && !context.link?.churchAdministrator) return nameMyselfAdministrator(context, expectedUpdatedAt);

    if (input.churchAdministrator !== undefined) authorize(context, "church:administrators");
    if (input.active !== undefined) authorize(context, "church:administer");
    // Nothing asked: nothing written (the Link's version stays, so no one else's edit turns stale)
    if (input.churchAdministrator === undefined && input.active === undefined) return readChurchLogin(church.id, userId);

    const { eventTypes, endedLeaderships, personId } = await db.$transaction(async (tx) => {
        // One change at a time per Church: two administrators removing each other can't leave it with none
        await tx.$executeRaw`SELECT 1 FROM "church" WHERE "id" = ${church.id} FOR UPDATE`;
        const link = await tx.link.findFirst({ where: { person: { userId }, churchId: church.id }, select: linkSelect });
        if (!link) throw churchLoginNotFound();

        const active = input.active ?? link.active;
        if (input.churchAdministrator && !active) {
            throw ApiError.conflict("A deactivated login can't be a Church administrator", "CHURCH_LOGIN_INACTIVE");
        }
        const churchAdministrator = active && (input.churchAdministrator ?? link.churchAdministrator);
        if (link.active && link.churchAdministrator && !churchAdministrator) {
            const others = await tx.link.count({
                where: { churchId: church.id, active: true, churchAdministrator: true, id: { not: link.id } },
            });
            if (others === 0)
                throw ApiError.conflict("The Church's last active administrator can't be removed", "LAST_CHURCH_ADMINISTRATOR");
        }

        const { count } = await tx.link.updateMany({
            where: { id: link.id, ...(expectedUpdatedAt && { updatedAt: expectedUpdatedAt }) },
            data: { active, churchAdministrator },
        });
        if (!count) throw ApiError.preconditionFailed();

        const entry = { userId: actor.userId, entity: "user", entityId: userId, churchId: church.id };
        const eventTypes: WebhookEventType[] = [];
        if (active !== link.active) {
            await audit({ ...entry, action: active ? "church.user-reactivate" : "church.user-deactivate" }, tx);
            eventTypes.push(active ? "church.user_linked" : "church.user_deactivated");
        }
        // A deactivation's dropped role is part of the deactivation, not an act of its own
        if (active && churchAdministrator !== link.churchAdministrator) {
            await audit({ ...entry, action: churchAdministrator ? "church.administrator-add" : "church.administrator-remove" }, tx);
            eventTypes.push(churchAdministrator ? "church.administrator_added" : "church.administrator_removed");
        }
        // Like the role, a deactivation ends every Ministry leadership; reactivating restores none
        const endedLeaderships =
            link.active && !active
                ? await endLinkLeaderships(tx, { id: link.id, personId: link.personId, churchId: church.id }, actor.userId)
                : [];
        return { eventTypes, endedLeaderships, personId: link.personId };
    });

    const login = await readChurchLogin(church.id, userId);
    for (const type of eventTypes) await emitEvent({ churchId: church.id, type, data: login, personId });
    await announceEndedLeaderships(church.id, personId, endedLeaderships);
    return login;
}

/**
 * An Instance administrator becomes the Church's administrator — even after its administrators deactivated their Link:
 * rescuing a Church is the point. The Church's log shows it as such, not as any naming.
 */
async function nameMyselfAdministrator({ actor, church }: ChurchContext, expectedUpdatedAt?: Date): Promise<ChurchLogin> {
    const personId = await personIdOfLogin(actor.userId);
    const wasLinked = await db.$transaction(async (tx) => {
        const link = await tx.link.findUnique({ where: { personId_churchId: { personId, churchId: church.id } }, select: linkSelect });
        if (expectedUpdatedAt && link && link.updatedAt.getTime() !== expectedUpdatedAt.getTime()) throw ApiError.preconditionFailed();
        await tx.link.upsert({
            where: { personId_churchId: { personId, churchId: church.id } },
            create: { personId, churchId: church.id, churchAdministrator: true },
            update: { active: true, churchAdministrator: true },
        });
        await audit(
            { action: "church.administrator-self-name", userId: actor.userId, entity: "user", entityId: actor.userId, churchId: church.id },
            tx,
        );
        return Boolean(link?.active);
    });
    const login = await readChurchLogin(church.id, actor.userId);
    if (!wasLinked) await emitEvent({ churchId: church.id, type: "church.user_linked", data: login, personId });
    await emitEvent({ churchId: church.id, type: "church.administrator_added", data: login, personId });
    return login;
}
