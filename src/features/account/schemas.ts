import type { useTranslations } from "next-intl";
import { z } from "zod";
import { churchDataBlockSchema } from "@/features/privacy/schemas";
import { preferencesResponseSchema } from "@/features/preferences/schemas";
import { unavailabilityRecordSchema } from "@/features/unavailability/schemas";
import { userSchema } from "@/features/users/schemas";

// Contract of the account self-service (privacy): export everything about me, delete my account.

type ValidationT = ReturnType<typeof useTranslations<"Validation">>;

/** Deleting is irreversible: the user types their e-mail to confirm (like GitHub does with repository names). */
export const deleteAccountSchema = (t: ValidationT) => z.object({ confirmEmail: z.email(t("emailInvalid")).trim() });

export type DeleteAccountInput = z.infer<ReturnType<typeof deleteAccountSchema>>;

export const accountExportSchema = z.object({
    exportedAt: z.date(),
    user: userSchema,
    preferences: preferencesResponseSchema,
    apiKeys: z.array(
        z.object({
            name: z.string().nullable(),
            access: z.string(),
            createdAt: z.date(),
            expiresAt: z.date().nullable(),
            lastUsedAt: z.date().nullable(),
        }),
    ),
    sessions: z.array(
        z.object({ createdAt: z.date(), expiresAt: z.date(), ipAddress: z.string().nullable(), userAgent: z.string().nullable() }),
    ),
    /** Audit log entries of actions performed by the user */
    activity: z.array(
        z.object({ action: z.string(), entity: z.string().nullable(), entityId: z.string().nullable(), createdAt: z.date() }),
    ),
    /** The person's own Unavailabilities (each Church's are in that Church's block), with reasons */
    unavailabilities: z.array(unavailabilityRecordSchema),
    /** The person's Links: every Church they belong to, by name */
    links: z.array(churchDataBlockSchema),
});

export type AccountExport = z.infer<typeof accountExportSchema>;
