import type { useTranslations } from "next-intl";
import { z } from "zod";

// Contract of the privacy feature: what a Church does with the personal data it keeps (removal, in this slice). Used by
// the service, the API routes, the UI and the OpenAPI documentation (safe to import in client components).

type ValidationT = ReturnType<typeof useTranslations<"Validation">>;

/**
 * Why a Link was removed, as `link.remove` records it: a Church administrator removed the Person, the person left the
 * Church, retention removed them, their login was deleted, or the Church was.
 */
export const REMOVAL_REASONS = ["administrator", "left", "retention", "accountDeletion", "churchDeletion"] as const;

export type RemovalReason = (typeof REMOVAL_REASONS)[number];

/** Removing a Person from a Church (`DELETE /churches/{id}/persons/{personId}`): their name typed, as a confirmation. */
export const removePersonSchema = (t: ValidationT) =>
    z.object({
        /** The Person's name, as the Church shows it (surrounding spaces ignored): `CONFIRMATION_MISMATCH` otherwise */
        confirmation: z.string().trim().min(1, t("required")),
    });

export type RemovePersonInput = z.infer<ReturnType<typeof removePersonSchema>>;

// ── Data protection contact ──────────────────────────────────────────────────

export const DATA_PROTECTION_CONTACT_NAME_MAX_LENGTH = 100;
const CONTACT_EMAIL_MAX_LENGTH = 254;
const CONTACT_PHONE_MAX_LENGTH = 40;

/**
 * Who answers the Church's people about their data (a person or a role), shown beside its Privacy notice. Public: the
 * Church shows it to anyone who reads the notice.
 */
export const dataProtectionContactSchema = z.object({
    /** A person or a role ("Secretaria da igreja") */
    name: z.string(),
    /** Lowercased */
    email: z.string(),
    /** E.164; null: none */
    phone: z.string().nullable(),
});

export type DataProtectionContact = z.infer<typeof dataProtectionContactSchema>;

/**
 * Setting the Data protection contact: a name and an e-mail, plus an optional phone typed national (read as one of the
 * Church's country) or international, stored in E.164 (`PHONE_INVALID`). It replaces the whole contact and cuts no new
 * notice version: it shows at once wherever the contact appears.
 */
export const dataProtectionContactInputSchema = (t: ValidationT) =>
    z.object({
        name: z
            .string()
            .trim()
            .min(1, t("required"))
            .max(DATA_PROTECTION_CONTACT_NAME_MAX_LENGTH, t("maxLength", { max: DATA_PROTECTION_CONTACT_NAME_MAX_LENGTH })),
        email: z
            .string()
            .trim()
            .pipe(z.email(t("emailInvalid")).max(CONTACT_EMAIL_MAX_LENGTH)),
        /** Blank or null: none */
        phone: z
            .string()
            .trim()
            .max(CONTACT_PHONE_MAX_LENGTH, t("maxLength", { max: CONTACT_PHONE_MAX_LENGTH }))
            .nullable()
            .optional(),
    });

export type DataProtectionContactInput = z.infer<ReturnType<typeof dataProtectionContactInputSchema>>;
