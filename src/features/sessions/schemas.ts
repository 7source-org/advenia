import { z } from "zod";

// Contract of the active sessions of the current user (signed-in browsers and devices).

export const sessionSchema = z
    .object({
        id: z.string(),
        createdAt: z.date(),
        /** Last time the session was refreshed (Better Auth refreshes it once a day while in use) */
        lastActiveAt: z.date(),
        expiresAt: z.date(),
        ipAddress: z.string().nullable(),
        userAgent: z.string().nullable(),
        /** The session making this request */
        current: z.boolean(),
    })
    .meta({ id: "Session" });

export type UserSession = z.infer<typeof sessionSchema>;
