import type { Prisma } from "@prisma/client";
import { ApiError } from "@/lib/api/errors";
import { type Paginated, toPrismaOrderBy, toPrismaPage } from "@/lib/api/pagination";
import { audit } from "@/lib/audit";
import { type Actor, auth } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
import { toRole } from "@/lib/auth/permissions";
import { createPasswordSetupLink } from "@/lib/auth/tokens";
import { db } from "@/lib/db";
import { queueEmail } from "@/lib/email";
import { env } from "@/lib/env";
import { consumeRateLimit } from "@/lib/rate-limit";
import { emitEvent } from "@/lib/webhooks";
import type { InviteUserInput, ListUsersQuery, UpdateUserInput, User } from "./schemas";

// Business rules of the users feature. Called by the UI (server components/actions) and by the API
// (src/app/api/v1) — never duplicate this logic in either of them.

const userSelect = {
    id: true,
    name: true,
    email: true,
    image: true,
    role: true,
    banned: true,
    emailVerified: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

const toUser = ({ banned, role, ...user }: UserRow): User => ({ ...user, role: toRole(role), active: !banned });

export async function listUsers(actor: Actor, query: ListUsersQuery): Promise<Paginated<User>> {
    authorize(actor, "users:read");
    const where: Prisma.UserWhereInput = {
        ...(query.role && (query.role === "admin" ? { role: "admin" } : { OR: [{ role: "user" }, { role: null }] })),
        ...(query.search && {
            AND: {
                OR: [{ name: { contains: query.search, mode: "insensitive" } }, { email: { contains: query.search, mode: "insensitive" } }],
            },
        }),
    };

    const [rows, total] = await Promise.all([
        db.user.findMany({ where, select: userSelect, orderBy: toPrismaOrderBy(query.sort), ...toPrismaPage(query) }),
        db.user.count({ where }),
    ]);

    return { data: rows.map(toUser), pagination: { page: query.page, pageSize: query.pageSize, total } };
}

export async function getUser(actor: Actor, id: string): Promise<User> {
    if (id !== actor.userId) authorize(actor, "users:read");
    const row = await db.user.findUnique({ where: { id }, select: userSelect });
    if (!row) throw ApiError.notFound("User not found", "USER_NOT_FOUND");
    return toUser(row);
}

/** The user performing the request (useful for integrations to check which account a key belongs to). */
export const getCurrentUser = (actor: Actor) => getUser(actor, actor.userId);

/** Creates the account without a password and e-mails a link (valid 7 days) to choose one. */
export async function inviteUser(actor: Actor, input: InviteUserInput): Promise<User> {
    authorize(actor, "users:manage");
    // Each invite sends an e-mail: cap it per admin (UI and API alike), so a leaked key can't spam from our domain
    await consumeRateLimit(`invite:${actor.userId}`, { points: 30, duration: 60 * 60 });
    const email = input.email.toLowerCase();
    if (await db.user.findUnique({ where: { email }, select: { id: true } })) {
        throw ApiError.conflict("A user with this e-mail already exists", "EMAIL_TAKEN");
    }

    const { user } = await auth.api.createUser({ body: { email, name: input.name, role: input.role } });
    const inviter = await db.user.findUnique({ where: { id: actor.userId }, select: { name: true } });

    await queueEmail({
        template: "invite",
        to: email,
        locale: input.locale ?? env.APP_DEFAULT_LOCALE,
        props: { name: input.name, inviter: inviter?.name ?? "", url: await createPasswordSetupLink(user.id) },
    });
    await audit({ action: "user.invite", userId: actor.userId, entity: "user", entityId: user.id, metadata: { role: input.role } });

    return getUser(actor, user.id);
}

/**
 * Changes role and/or activation. `expectedUpdatedAt` (from If-Match) makes it fail with 412 when someone else
 * changed the user meanwhile. Admins can't change their own account, and the last active admin is protected.
 */
export async function updateUser(actor: Actor, id: string, input: UpdateUserInput, expectedUpdatedAt?: Date): Promise<User> {
    authorize(actor, "users:manage");
    if (id === actor.userId) {
        throw ApiError.forbidden("You can't change your own role or deactivate yourself", "SELF_CHANGE_NOT_ALLOWED");
    }

    const current = await getUser(actor, id);
    const losesAdmin = current.role === "admin" && current.active && (input.role === "user" || input.active === false);
    if (losesAdmin) {
        const otherAdmins = await db.user.count({ where: { role: "admin", NOT: { banned: true }, id: { not: id } } });
        if (otherAdmins === 0) throw ApiError.conflict("The last active admin can't be demoted or deactivated", "LAST_ADMIN");
    }

    const data: Prisma.UserUpdateManyMutationInput = {
        ...(input.role && { role: input.role }),
        ...(input.active !== undefined && { banned: !input.active, banReason: input.active ? null : "Deactivated by an admin" }),
    };

    await db.$transaction(async (tx) => {
        const { count } = await tx.user.updateMany({ where: { id, ...(expectedUpdatedAt && { updatedAt: expectedUpdatedAt }) }, data });
        if (!count) throw ApiError.preconditionFailed();
        // Deactivation takes effect immediately: sign the user out everywhere
        if (input.active === false) await tx.session.deleteMany({ where: { userId: id } });
        await audit({ action: "user.update", userId: actor.userId, entity: "user", entityId: id, metadata: input }, tx);
    });

    const user = await getUser(actor, id);
    await emitEvent({ type: "user.updated", data: user });
    return user;
}
