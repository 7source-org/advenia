// Constants the browser takes without the schemas, and so without Zod; `schemas.ts` re-exports them.

/** Accepted formats. The type is detected from the file content, never trusted from the client. SVG is not
 * accepted: it can carry scripts. */
export const AVATAR_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export type AvatarType = (typeof AVATAR_TYPES)[number];

export const AVATAR_MAX_SIZE_MB = 2;
export const AVATAR_MAX_BYTES = AVATAR_MAX_SIZE_MB * 1024 * 1024;
