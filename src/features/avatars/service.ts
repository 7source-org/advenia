import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { authorize } from "@/lib/auth/authorize";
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

/** Both logins hold an active Link in the same active Church. */
async function sharesActiveChurch(userId: string, otherUserId: string): Promise<boolean> {
    const church = await db.church.findFirst({
        where: {
            ...notDeleted,
            active: true,
            AND: [{ links: { some: { userId, active: true } } }, { links: { some: { userId: otherUserId, active: true } } }],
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
    if (file.size > AVATAR_MAX_BYTES) {
        throw ApiError.badRequest(`The image exceeds the ${AVATAR_MAX_SIZE_MB} MB limit`, "FILE_TOO_LARGE");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const contentType = detectImageType(bytes);
    if (!contentType) throw ApiError.badRequest("Only PNG, JPEG and WebP images are accepted", "UNSUPPORTED_FILE_TYPE");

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

/** Removes the stored picture of a user being deleted (account deletion) — no audit, no user update. */
export const deleteAvatarFile = (userId: string) => deleteFile(avatarKey(userId));

/** The picture itself — the user's own, or anyone's with `users:read` (same rule as reading the user). */
/**
 * A login's picture: seen by its owner, by whoever may see every user, and by whoever shares an active Church with them
 * (both with an active Link: its people see each other's faces, e.g. a Ministry's leaders).
 */
export async function getAvatar(actor: Actor, userId: string) {
    if (userId !== actor.userId && !can(actor, "users:read") && !(await sharesActiveChurch(actor.userId, userId))) {
        authorize(actor, "users:read");
    }
    const user = await db.user.findUnique({ where: { id: userId }, select: { image: true } });
    const file = user?.image ? await getFile(avatarKey(userId)) : null;
    if (!file) throw ApiError.notFound("This user has no picture", "AVATAR_NOT_FOUND");
    return file;
}
