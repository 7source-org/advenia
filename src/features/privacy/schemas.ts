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
