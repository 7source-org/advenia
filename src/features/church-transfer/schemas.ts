import type { useTranslations } from "next-intl";
import { z } from "zod";
import { auditActorSchema } from "@/features/audit/schemas";
import { SLUG_MAX_LENGTH, isValidSlug } from "@/features/churches/slug";
import { paginationQuery } from "@/lib/api/pagination";

// Contract of the Church export and import (GLOSSARY.md, ADR 0009): made only to move a Church to another Instance.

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

// ── Import ───────────────────────────────────────────────────────────────────

/** Body that starts an import. The password only has to be one: whether it opens the file is the service's to tell. */
export const startChurchImportSchema = (t: ValidationT) =>
    z.object({
        uploadId: z.string().min(1, t("required")).describe("The export, sent to `POST /api/v1/uploads?purpose=churchImport`"),
        password: z
            .string()
            .min(1, t("required"))
            .max(CHURCH_EXPORT_PASSWORD_MAX_LENGTH, t("passwordMax", { max: CHURCH_EXPORT_PASSWORD_MAX_LENGTH }))
            .describe("The password the export was made with. Never stored"),
        slug: z
            .string()
            .trim()
            .max(SLUG_MAX_LENGTH, t("maxLength", { max: SLUG_MAX_LENGTH }))
            .refine(isValidSlug, t("slugInvalid"))
            .optional()
            .describe("The Church's address here, when the exported one is taken (default: the exported one)"),
    });
export type StartChurchImportInput = z.output<ReturnType<typeof startChurchImportSchema>>;

/** Why an import failed after it started: each has its text in `Errors.codes`. */
export const CHURCH_IMPORT_FAILURES = ["CHURCH_IMPORT_CORRUPTED", "CHURCH_IMPORT_SLUG_TAKEN", "CHURCH_IMPORT_FAILED"] as const;
export type ChurchImportFailure = (typeof CHURCH_IMPORT_FAILURES)[number];

export const churchImportSchema = z
    .object({
        id: z.string(),
        /** `checking`: the whole file is read, nothing written yet */
        status: z.enum(["queued", "checking", "importing", "done", "failed"]),
        /** Why it failed (an error code); null otherwise */
        failureCode: z.enum(CHURCH_IMPORT_FAILURES).nullable(),
        sourceChurchName: z.string(),
        /** The address the Church is to have here */
        slug: z.string(),
        /** The Church it created, once done */
        churchId: z.string().nullable(),
        createdAt: z.date(),
        finishedAt: z.date().nullable(),
    })
    .meta({ id: "ChurchImport" });
export type ChurchImport = z.infer<typeof churchImportSchema>;

export const isImportInProgress = (item: ChurchImport): item is ChurchImport & { status: "queued" | "checking" | "importing" } =>
    item.status !== "done" && item.status !== "failed";

/** Newest first, always. */
export const listChurchImportsQuery = paginationQuery;
export type ListChurchImportsQuery = z.infer<typeof listChurchImportsQuery>;
