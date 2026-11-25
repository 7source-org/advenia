import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaOrderBy, toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import { createInvitedLogin, discardInvitedLogin, sendInvitation } from "@/features/users/service";
import type { Actor } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
import { type ChurchRole, can } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import {
    type Church,
    type ChurchListItem,
    type CreateChurchInput,
    type ListChurchesQuery,
    type MyChurch,
    type MyChurchesQuery,
    type UpdateChurchInput,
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
const activeLinkOf = (actor: Actor): Prisma.LinkWhereInput => ({ userId: actor.userId, active: true });

/**
 * Churches the actor can see: every one (inactive included) for an Instance administrator; otherwise the active
 * Churches where they hold an active Link.
 */
const visibleChurches = (actor: Actor): Prisma.ChurchWhereInput =>
    can(actor, "churches:manage") ? {} : { active: true, links: { some: activeLinkOf(actor) } };

// ── Church context ───────────────────────────────────────────────────────────

/** The Church of a request and the actor's standing in it: what every Church-scoped page, action and route starts from. */
export type ChurchContext = {
    church: Church;
    actor: Actor;
    /** The actor's active Link in this Church (null: not linked — only an Instance administrator gets that far) */
    link: { churchAdministrator: boolean } | null;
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
        select: { ...churchSelect, links: { where: activeLinkOf(actor), select: { churchAdministrator: true } } },
    });
    if (!row) throw churchNotFound();

    const { links, ...church } = row;
    // An inactive Church hides even an active Link: only the Instance administrator's own role reaches it then
    const link = church.active ? (links[0] ?? null) : null;
    const churchRoles: ChurchRole[] = [
        ...(link ? (["linked"] as const) : []),
        ...(link?.churchAdministrator ? (["churchAdministrator"] as const) : []),
        ...(can(actor, "churches:manage") ? (["instanceAdministrator"] as const) : []),
    ];
    return { church: toChurch(church), actor, link, churchRoles };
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
    const where: Prisma.ChurchWhereInput = { active: true, links: { some: activeLinkOf(actor) } };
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
    else if (can(context, "church:audit")) await auditVisit(context);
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
    await db.link.updateMany({ where: { ...activeLinkOf(context.actor), churchId: context.church.id }, data: { lastUsedAt: now } });
}

async function auditVisit({ actor, church }: ChurchContext) {
    // Pages, not API calls, are visits: only a session has one to count by
    if (!actor.sessionId) return;
    // The Church's administrators read this entry: it carries a digest of the session, never its id
    const session = createHash("sha256").update(actor.sessionId).digest("hex").slice(0, 16);
    const visited = await db.auditLog.findFirst({
        where: { action: "church.visit", churchId: church.id, userId: actor.userId, metadata: { path: ["session"], equals: session } },
        select: { id: true },
    });
    if (visited) return;
    await audit({
        action: "church.visit",
        userId: actor.userId,
        entity: "church",
        entityId: church.id,
        churchId: church.id,
        metadata: { session },
    });
}

/** Where the actor lands after signing in: their last-used reachable Church, else their first by name (null: none). */
export async function landingChurch(actor: Actor): Promise<Church | null> {
    const link = await db.link.findFirst({
        where: { ...activeLinkOf(actor), church: { active: true } },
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
    const { administratorEmail, administratorName, ...settings } = input;
    assertSlugAllowed(settings.slug);
    // Checked before inviting, so a taken slug never leaves an invited login behind (the unique index still decides)
    if (await db.church.findUnique({ where: { slug: settings.slug }, select: { id: true } })) throw slugTaken();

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
            await tx.link.create({ data: { userId: administratorId, churchId: created.id, churchAdministrator: true } });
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
    const { slug, ...sent } = input;
    const settings = Object.fromEntries(Object.entries(sent).filter(([, value]) => value !== undefined)) as typeof sent;
    if (Object.keys(settings).length > 0) authorize(context, "church:administer");
    // Sending the slug it already has (e.g. a whole GET body back) changes nothing, so it needs no permission
    const slugChanges = slug !== undefined && slug !== context.church.slug;
    if (slugChanges) {
        authorize(actor, "churches:manage");
        assertSlugAllowed(slug);
    }
    if (Object.keys(settings).length === 0 && !slugChanges) return context.church;

    try {
        await db.$transaction(async (tx) => {
            const { count } = await tx.church.updateMany({
                where: { id, ...(expectedUpdatedAt && { updatedAt: expectedUpdatedAt }) },
                data: { ...settings, ...(slugChanges && { slug }) },
            });
            if (!count) throw ApiError.preconditionFailed();
            const entry = { userId: actor.userId, entity: "church", entityId: id };
            // The settings are the Church's own business; its address is the Instance's, like its creation
            if (Object.keys(settings).length > 0) await audit({ ...entry, action: "church.update", churchId: id, metadata: settings }, tx);
            if (slugChanges) {
                await audit({ ...entry, action: "church.slug-change", metadata: { slug, previousSlug: context.church.slug } }, tx);
            }
        });
    } catch (error) {
        throw isSlugTaken(error) ? slugTaken() : error;
    }

    return getChurch(actor, id);
}
