import { z } from "zod";
import { AVATAR_MAX_SIZE_MB } from "./constants";

// Contract of the avatars feature (profile picture) — used by the service, the API routes, the UI and OpenAPI.

export * from "./constants";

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
