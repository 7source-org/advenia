import type { useTranslations } from "next-intl";
import { z } from "zod";

type ValidationT = ReturnType<typeof useTranslations<"Validation">>;

/** Allowed lifetimes of a key, in days ("never" = no expiration). */
export const API_KEY_EXPIRATIONS = ["30", "90", "365", "never"] as const;

/** "read" = GET and the people searches; "write" = read and change (see API scopes in src/lib/auth/permissions.ts) */
export const API_KEY_ACCESS = ["read", "write"] as const;

export const createApiKeySchema = (t: ValidationT) =>
    z.object({
        name: z
            .string()
            .trim()
            .min(1, t("required"))
            .max(50, t("maxLength", { max: 50 })),
        expiresInDays: z.enum(API_KEY_EXPIRATIONS),
        access: z.enum(API_KEY_ACCESS),
    });

export type CreateApiKeyInput = z.infer<ReturnType<typeof createApiKeySchema>>;

export type ApiKeySummary = {
    id: string;
    name: string | null;
    /** First characters of the key, to recognize it (the full key is only shown once, at creation) */
    start: string | null;
    access: (typeof API_KEY_ACCESS)[number];
    createdAt: Date;
    expiresAt: Date | null;
    lastUsedAt: Date | null;
};
