import { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaOrderBy, toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
import { can } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import type { Church, CreateChurchInput, ListChurchesQuery } from "./schemas";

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

const toChurch = (row: ChurchRow): Church => row as Church;

const churchNotFound = () => ApiError.notFound("Church not found", "CHURCH_NOT_FOUND");

/**
 * Churches the actor can see: every one for an Instance administrator; none yet for anyone else (Links, which tie a
 * login to its Churches, come with the Church context). A Church out of reach is "not found", never "forbidden", so
 * its existence doesn't leak.
 */
const visibleChurches = (actor: Actor): Prisma.ChurchWhereInput | null => (can(actor, "churches:manage") ? {} : null);

export async function listChurches(actor: Actor, query: ListChurchesQuery): Promise<Paginated<Church>> {
    const visible = visibleChurches(actor);
    const pagination = { page: query.page, pageSize: query.pageSize };
    if (!visible) return { data: [], pagination: { ...pagination, total: 0 } };

    const where: Prisma.ChurchWhereInput = {
        ...visible,
        ...(query.search && {
            OR: [{ name: { contains: query.search, mode: "insensitive" } }, { slug: { contains: query.search, mode: "insensitive" } }],
        }),
    };
    const [rows, total] = await Promise.all([
        db.church.findMany({ where, select: churchSelect, orderBy: toPrismaOrderBy(query.sort), ...toPrismaPage(query) }),
        db.church.count({ where }),
    ]);
    return { data: rows.map(toChurch), pagination: { ...pagination, total } };
}

async function findVisibleChurch(actor: Actor, where: Prisma.ChurchWhereUniqueInput): Promise<Church> {
    const visible = visibleChurches(actor);
    const row = visible && (await db.church.findFirst({ where: { ...where, ...visible }, select: churchSelect }));
    if (!row) throw churchNotFound();
    return toChurch(row);
}

export const getChurch = (actor: Actor, id: string) => findVisibleChurch(actor, { id });

/** The Church of a UI path (`/<slug>`). */
export const getChurchBySlug = (actor: Actor, slug: string) => findVisibleChurch(actor, { slug });

/** Creates a Church (Instance administrator only). */
export async function createChurch(actor: Actor, input: CreateChurchInput): Promise<Church> {
    authorize(actor, "churches:manage");
    const row = await db.church.create({ data: input, select: churchSelect }).catch((error: unknown) => {
        throw isSlugTaken(error) ? ApiError.conflict("Another Church already has this slug", "CHURCH_SLUG_TAKEN") : error;
    });
    await audit({ action: "church.create", userId: actor.userId, entity: "church", entityId: row.id, metadata: { slug: row.slug } });
    return toChurch(row);
}
