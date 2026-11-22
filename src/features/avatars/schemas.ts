import { z } from "zod";

// Contract of the avatars feature (profile picture) — used by the service, the API routes, the UI and OpenAPI.

/** Accepted formats. The type is detected from the file content, never trusted from the client. SVG is not
 * accepted: it can carry scripts. */
export const AVATAR_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export type AvatarType = (typeof AVATAR_TYPES)[number];

export const AVATAR_MAX_SIZE_MB = 2;
export const AVATAR_MAX_BYTES = AVATAR_MAX_SIZE_MB * 1024 * 1024;

export const avatarSchema = z
    .object({
        /** URL of the picture (served by `GET /api/v1/users/{id}/avatar`, authenticated); null = no picture */
        image: z.string().nullable(),
    })
    .meta({ id: "Avatar" });

export type Avatar = z.infer<typeof avatarSchema>;

/** Multipart body of `POST /api/v1/me/avatar` (documentation only: the route reads `FormData`). */
export const uploadAvatarSchema = z.object({
    file: z.string().meta({ format: "binary", description: `PNG, JPEG or WebP, up to ${AVATAR_MAX_SIZE_MB} MB` }),
});
