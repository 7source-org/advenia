import type { useTranslations } from "next-intl";
import { z } from "zod";
import { auditActorSchema } from "@/features/audit/schemas";
import { paginationQuery } from "@/lib/api/pagination";

// Contract of the Church export (GLOSSARY.md, ADR 0009): made only to move a Church to another Instance.

type ValidationT = ReturnType<typeof useTranslations<"Validation">>;

export const CHURCH_EXPORT_PASSWORD_MIN_LENGTH = 12;
export const CHURCH_EXPORT_PASSWORD_MAX_LENGTH = 128;

const exportPassword = (t: ValidationT) =>
    z
        .string()
        .min(CHURCH_EXPORT_PASSWORD_MIN_LENGTH, t("passwordMin", { min: CHURCH_EXPORT_PASSWORD_MIN_LENGTH }))
        .max(CHURCH_EXPORT_PASSWORD_MAX_LENGTH, t("passwordMax", { max: CHURCH_EXPORT_PASSWORD_MAX_LENGTH }));

/** Body of the request. A missing acknowledgement is the service's refusal, with a code of its own. */
export const requestChurchExportSchema = (t: ValidationT) =>
    z.object({
        acknowledged: z.boolean().default(false).describe("Whether the person read what is and is not exported; refused unless `true`"),
        password: exportPassword(t).describe("Opens the file on import. Never stored: without it the file is useless"),
    });
export type RequestChurchExportInput = z.output<ReturnType<typeof requestChurchExportSchema>>;

/** The wizard's password step: typed twice. */
export const exportPasswordFormSchema = (t: ValidationT) =>
    z
        .object({ password: exportPassword(t), confirmPassword: z.string() })
        .refine((data) => data.password === data.confirmPassword, { message: t("passwordsMismatch"), path: ["confirmPassword"] });
export type ExportPasswordForm = z.infer<ReturnType<typeof exportPasswordFormSchema>>;

/** Why an export failed: each has its text in `Errors.codes`. */
const CHURCH_EXPORT_FAILURES = ["CHURCH_EXPORT_FAILED"] as const;

export const churchExportSchema = z
    .object({
        id: z.string(),
        /** `expired`: its file was erased */
        status: z.enum(["queued", "generating", "ready", "failed", "expired"]),
        /** Why it failed (an error code); null otherwise */
        failureCode: z.enum(CHURCH_EXPORT_FAILURES).nullable(),
        /** Bytes of the file, once ready */
        size: z.number().int().nullable(),
        createdAt: z.date(),
        readyAt: z.date().nullable(),
        /** From when the file can no longer be downloaded */
        expiresAt: z.date().nullable(),
    })
    .meta({ id: "ChurchExport" });
export type ChurchExport = z.infer<typeof churchExportSchema>;

/** An export as the Church's list shows it: with every copy that left. */
export const listedChurchExportSchema = churchExportSchema
    .extend({
        requestedBy: auditActorSchema,
        /** Newest first, as the Church's audit log holds them: gone with its entries, kept for a limited time */
        downloads: z.array(z.object({ by: auditActorSchema, at: z.date() })),
    })
    .meta({ id: "ListedChurchExport" });
export type ListedChurchExport = z.infer<typeof listedChurchExportSchema>;

/** Newest first, always. */
export const listChurchExportsQuery = paginationQuery;
export type ListChurchExportsQuery = z.infer<typeof listChurchExportsQuery>;

/** What goes into the file, by key: each has its text in `ChurchExport.exported`. */
export const EXPORTED_CONTENTS = [
    "settings",
    "people",
    "links",
    "ministries",
    "services",
    "assignments",
    "unavailability",
    "consent",
    "invitations",
    "auditLog",
] as const;

/** What never leaves the Instance, by key: each has its text in `ChurchExport.notExported`. */
export const NOT_EXPORTED_CONTENTS = ["logins", "ownUnavailability", "integrations", "notifications", "tokens", "removedPeople"] as const;

/** What is and is not exported, in the viewer's language: what must be read before requesting one. */
export const churchExportContentsSchema = z
    .object({
        /** What the file is for, and the personal data and minors it holds */
        warning: z.string(),
        exported: z.array(z.object({ key: z.enum(EXPORTED_CONTENTS), text: z.string() })),
        notExported: z.array(z.object({ key: z.enum(NOT_EXPORTED_CONTENTS), text: z.string() })),
        /** The sentence `acknowledged: true` stands for */
        acknowledgement: z.string(),
    })
    .meta({ id: "ChurchExportContents" });
export type ChurchExportContents = z.infer<typeof churchExportContentsSchema>;
