import type { User } from "@/features/users/schemas";

/** A row of the Users table: only what it and its actions use, with its version (updatedAt) as ISO. */
export type UserRow = Pick<User, "id" | "name" | "email" | "image" | "role" | "active" | "createdAt"> & { updatedAt: string };

/** Names every field it sends, so a new field of a User stays on the server. */
export const toUserRow = (user: User): UserRow => ({
    id: user.id,
    name: user.name,
    email: user.email,
    image: user.image,
    role: user.role,
    active: user.active,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt.toISOString(),
});
