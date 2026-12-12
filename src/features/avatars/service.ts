import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { can } from "@/lib/auth/permissions";
import { db, notDeleted } from "@/lib/db";
import { deleteFile, getFile, uploadFile } from "@/lib/storage";
import { AVATAR_MAX_BYTES, AVATAR_MAX_SIZE_MB, type Avatar, type AvatarType } from "./schemas";

// Profile pictures. One object per user in storage (`avatars/<userId>`), served through the API so access is
// checked on every request. `user.image` holds the public URL with a version, so browsers can cache it forever
// and still see a new picture right away.

const avatarKey = (userId: string) => `avatars/${userId}`;
const avatarUrl = (userId: string) => `/api/v1/users/${userId}/avatar?v=${Date.now()}`;

const SIGNATURES: { type: AvatarType; matches: (bytes: Uint8Array) => boolean }[] = [
    { type: "image/png", matches: (b) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, i) => b[i] === byte) },
    { type: "image/jpeg", matches: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
    {
        type: "image/webp",
        matches: (b) => String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP",
    },
];

/** Image type from the file's magic bytes (the declared content type can't be trusted). */
export function detectImageType(bytes: Uint8Array): AvatarType | null {
    return SIGNATURES.find(({ matches }) => matches(bytes))?.type ?? null;
}

/** An image's declared size within the avatar limit (checked before reading it). */
export function assertAvatarSize(size: number) {
    if (size > AVATAR_MAX_BYTES) throw ApiError.badRequest(`The image exceeds the ${AVATAR_MAX_SIZE_MB} MB limit`, "FILE_TOO_LARGE");
}

/** The type of an image accepted as an avatar, judged by its content. */
export function avatarTypeOf(bytes: Uint8Array): AvatarType {
    const type = detectImageType(bytes);
    if (!type) throw ApiError.badRequest("Only PNG, JPEG and WebP images are accepted", "UNSUPPORTED_FILE_TYPE");
    return type;
}

/**
 * The version of a login's picture when it is one stored here (the `v` of its URL, new on every upload); null for none
 * or for an image elsewhere (a social sign-in's).
 */
export function storedAvatarVersion(userId: string, image: string | null): string | null {
    if (!image?.startsWith(`/api/v1/users/${userId}/avatar?`)) return null;
    return new URL(image, "http://localhost").searchParams.get("v");
}

/** The storage key of a login's picture when it is one stored here; null for none or for an image elsewhere. */
export const storedAvatarKey = (userId: string, image: string | null): string | null =>
    storedAvatarVersion(userId, image) === null ? null : avatarKey(userId);

/** Both logins hold an active Link in the same active Church. */
async function sharesActiveChurch(userId: string, otherUserId: string): Promise<boolean> {
    const church = await db.church.findFirst({
        where: {
            ...notDeleted,
            active: true,
            AND: [
                { links: { some: { person: { userId }, active: true } } },
                { links: { some: { person: { userId: otherUserId }, active: true } } },
            ],
        },
        select: { id: true },
    });
    return Boolean(church);
}

/** `file` is the `file` field of the multipart form (API and Server Action alike). */
export async function setAvatar(actor: Actor, file: FormDataEntryValue | null): Promise<Avatar> {
    if (!(file instanceof Blob) || file.size === 0) {
        throw ApiError.badRequest("Send the image as multipart/form-data in the `file` field", "FILE_REQUIRED");
    }
    assertAvatarSize(file.size);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const contentType = avatarTypeOf(bytes);

    await uploadFile({ key: avatarKey(actor.userId), body: bytes, contentType });
    const { image } = await db.user.update({
        where: { id: actor.userId },
        data: { image: avatarUrl(actor.userId) },
        select: { image: true },
    });
    await audit({ action: "user.avatar-update", userId: actor.userId, entity: "user", entityId: actor.userId });
    return { image };
}

export async function removeAvatar(actor: Actor): Promise<void> {
    await db.user.update({ where: { id: actor.userId }, data: { image: null } });
    await deleteFile(avatarKey(actor.userId));
    await audit({ action: "user.avatar-remove", userId: actor.userId, entity: "user", entityId: actor.userId });
}

/**
 * Stores an image already checked (type and size) as a login's picture, for features that give a new login one (a
 * Person's photo moving to the login made on accepting an Invitation). Returns the `user.image` URL to save; no audit.
 */
export async function storeAvatarFile(userId: string, bytes: Uint8Array, contentType: AvatarType): Promise<string> {
    await uploadFile({ key: avatarKey(userId), body: bytes, contentType });
    return avatarUrl(userId);
}

/** A login's stored picture (null: none), for features that check access themselves (a Church's Person photo). */
export const avatarFile = (userId: string) => getFile(avatarKey(userId));

/** Removes the stored picture of a user being deleted (account deletion) — no audit, no user update. */
export const deleteAvatarFile = (userId: string) => deleteFile(avatarKey(userId));

/**
 * A login's picture: seen by its owner, by whoever may see every user, and by whoever shares an active Church with them
 * (both with an active Link: its people see each other's faces, e.g. a Ministry's leaders).
 */
export async function getAvatar(actor: Actor, userId: string) {
    const allowed = userId === actor.userId || can(actor, "users:read") || (await sharesActiveChurch(actor.userId, userId));
    if (!allowed) throw ApiError.forbidden("Not your picture, nor of anyone sharing an active Church with you");
    const user = await db.user.findUnique({ where: { id: userId }, select: { image: true } });
    const file = user?.image ? await getFile(avatarKey(userId)) : null;
    if (!file) throw ApiError.notFound("This user has no picture", "AVATAR_NOT_FOUND");
    return file;
}
