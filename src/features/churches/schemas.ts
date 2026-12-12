import { whatsAppSummarySchema } from "@/features/whatsapp/schemas";
import type { useTranslations } from "next-intl";
import { z } from "zod";
import { ministryCatalogKeysSchema } from "@/features/ministries/schemas";
import { retentionMonthsSchema, dataProtectionContactInputSchema, dataProtectionContactSchema } from "@/features/privacy/schemas";
import { locales } from "@/i18n/config";
import { isCountry } from "@/i18n/countries";
import { isTimeZone } from "@/i18n/time-zone";
import { paginationQuery, sortQuery } from "@/lib/api/pagination";
import { SLUG_MAX_LENGTH, isReservedSlug, isValidSlug } from "./slug";

// Contract of the churches feature — used by the service, the API routes and the OpenAPI documentation.

type ValidationT = ReturnType<typeof useTranslations<"Validation">>;

export const CONFIRMATION_DEADLINE_MAX_DAYS = 365;
export const confirmationDeadlineDaysSchema = z.number().int().min(1).max(CONFIRMATION_DEADLINE_MAX_DAYS).nullable();

/** Reminder days of a Church: up to 3 distinct whole numbers from 1 to 30 (empty: no reminders). */
export const REMINDER_DAYS_MAX = 30;
export const REMINDER_DAYS_MAX_COUNT = 3;

/** Reminder days as stored and shown: distinct, from the earliest reminder (most days before) to the last. */
export const reminderDaysSchema = z.array(z.number().int().min(1).max(REMINDER_DAYS_MAX)).max(REMINDER_DAYS_MAX_COUNT);

/** Reminder days sent: up to 3 distinct whole numbers from 1 to 30 (empty: no reminders), kept largest first. */
export const reminderDaysInputSchema = (t: ValidationT) =>
    z
        .array(
            z
                .number({ error: t("reminderDaysInvalid") })
                .int(t("reminderDaysInvalid"))
                .min(1, t("reminderDaysInvalid"))
                .max(REMINDER_DAYS_MAX, t("reminderDaysInvalid")),
            { error: t("reminderDaysInvalid") },
        )
        .max(REMINDER_DAYS_MAX_COUNT, t("reminderDaysTooMany", { max: REMINDER_DAYS_MAX_COUNT }))
        .refine((days) => new Set(days).size === days.length, t("reminderDaysRepeated"))
        .transform((days) => [...days].sort((a, b) => b - a));

export const churchSchema = z.object({
    id: z.string(),
    name: z.string(),
    /** First segment of the Church's UI paths (`/<slug>`) */
    slug: z.string(),
    /** IANA time zone of the Church's Services */
    timeZone: z.string(),
    /** ISO 3166-1 alpha-2 country code — defaults and display only */
    country: z.string(),
    /** Language used for people without a preference */
    defaultLanguage: z.enum(locales),
    /** false = deactivated: hidden from its people, data intact */
    active: z.boolean(),
    requireConsent: z.boolean(),
    retentionMonths: retentionMonthsSchema,
    /** Optional confirmation deadline in calendar days before a Service's local start date (null: disabled) */
    confirmationDeadlineDays: confirmationDeadlineDaysSchema,
    /** Days before each Service its people are reminded, largest first (empty: no reminders) */
    reminderDays: reminderDaysSchema,
    /** Who answers its people about their data (null: not set yet; required to publish the Privacy notice) */
    dataProtectionContact: dataProtectionContactSchema.nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
});

export type Church = z.infer<typeof churchSchema>;

/** A Church in the Church list. */
export const churchListItemSchema = churchSchema.extend({
    /** Active Links in the Church (including Guests and Links awaiting Consent) */
    activePersonCount: z.number().int().min(0),
    /** Active Church administrators — 0 means the Church needs one named */
    administratorCount: z.number().int().min(0),
    /** When it was imported from another Instance (null: created here) */
    importedAt: z.date().nullable(),
    /** When it was first activated after its import, which invites its Church administrators (null: not yet, or created here) */
    importActivatedAt: z.date().nullable(),
    whatsApp: whatsAppSummarySchema.optional(),
});

export type ChurchListItem = z.infer<typeof churchListItemSchema>;

/** Whether activating the Church is its first time since it was imported, which invites its Church administrators. */
export const awaitsFirstActivation = ({ importedAt, importActivatedAt }: Pick<ChurchListItem, "importedAt" | "importActivatedAt">) =>
    importedAt !== null && importActivatedAt === null;

/** One of the caller's own Churches (`GET /api/v1/me/church-contexts`). */
export const myChurchContextSchema = churchSchema.extend({
    /** Whether the caller is one of its Church administrators */
    churchAdministrator: z.boolean(),
    /** Whether the caller leads at least one of its Ministries (then sees and registers its people) */
    ministryLeader: z.boolean(),
    /** When the caller last opened it (null: never) — the most recent is where they land after signing in */
    lastUsedAt: z.date().nullable(),
    /** Whether the caller has a pending personal action in this Church (never leader/admin operational items) */
    hasPendingPersonalAction: z.boolean(),
});

export type MyChurchContext = z.infer<typeof myChurchContextSchema>;

export const myChurchContextsQuery = paginationQuery.extend({
    sort: sortQuery(["name", "createdAt"], "name:asc"),
});

export type MyChurchContextsQuery = z.infer<typeof myChurchContextsQuery>;

export const listChurchesQuery = paginationQuery.extend({
    /** Case-insensitive match on name or slug */
    search: z.string().trim().min(1).max(100).optional(),
    sort: sortQuery(["name", "slug", "country", "createdAt"], "name:asc"),
});

export type ListChurchesQuery = z.infer<typeof listChurchesQuery>;

/** Slug of a new Church (or a changed one): format first, then the reserved list. */
export const slugSchema = (t: ValidationT) =>
    z
        .string()
        .trim()
        .max(SLUG_MAX_LENGTH, t("maxLength", { max: SLUG_MAX_LENGTH }))
        .refine(isValidSlug, t("slugInvalid"))
        .refine((slug) => !isReservedSlug(slug), t("slugReserved"));

/** The settings a Church administrator keeps (and the Instance administrator gives at creation). */
const churchSettingsShape = (t: ValidationT) => ({
    name: z
        .string()
        .trim()
        .min(2, t("churchNameRequired"))
        .max(100, t("maxLength", { max: 100 })),
    country: z.string().refine(isCountry, t("countryRequired")),
    timeZone: z.string().refine(isTimeZone, t("timeZoneRequired")),
    defaultLanguage: z.enum(locales, t("languageRequired")),
});

/** Create: the Instance administrator gives every required setting. */
export const createChurchSchema = (t: ValidationT) =>
    z.object({
        ...churchSettingsShape(t),
        slug: slugSchema(t),
        /** The first Church administrator: registered as a Person and invited "as Church administrator" (the caller's own e-mail is linked at once) */
        administratorEmail: z.email(t("emailInvalid")),
        /** The Person's name until they accept (default: the e-mail before the "@"); an existing login's own name wins then */
        administratorName: z
            .string()
            .trim()
            .max(100, t("maxLength", { max: 100 }))
            .optional(),
        /** Keys of the default Ministries it starts with (default: all eight; `[]`: none), named in its default language */
        defaultMinistries: ministryCatalogKeysSchema(t).optional(),
    });

export type CreateChurchInput = z.infer<ReturnType<typeof createChurchSchema>>;

/** Church settings form: every setting a Church administrator keeps. */
export const churchSettingsSchema = (t: ValidationT) => z.object(churchSettingsShape(t));

export type ChurchSettingsInput = z.infer<ReturnType<typeof churchSettingsSchema>>;

/** Slug form: the Instance administrator's change of address (old links stop working). */
export const churchSlugSchema = (t: ValidationT) => z.object({ slug: slugSchema(t) });

export type ChurchSlugInput = z.infer<ReturnType<typeof churchSlugSchema>>;

export const confirmationDeadlineInputSchema = (t: ValidationT) =>
    z
        .number({ error: t("confirmationDeadlineDaysInvalid") })
        .int(t("confirmationDeadlineDaysInvalid"))
        .min(1, t("confirmationDeadlineDaysInvalid"))
        .max(CONFIRMATION_DEADLINE_MAX_DAYS, t("confirmationDeadlineDaysInvalid"))
        .nullable();

/**
 * PATCH: only the fields sent change. The settings are the Church administrators'; the slug and `active` are the
 * Instance administrator's.
 */
export const updateChurchSchema = (t: ValidationT) =>
    z
        .object({
            ...churchSettingsShape(t),
            slug: slugSchema(t),
            /** false = deactivated (Instance administrator only): hidden from its people, data intact */
            active: z.boolean(),
            requireConsent: z.boolean(),
            retentionMonths: retentionMonthsSchema,
            confirmationDeadlineDays: confirmationDeadlineInputSchema(t),
            /** Up to 3 distinct whole numbers from 1 to 30; `[]` turns reminders off. Reminders not yet sent follow it */
            reminderDays: reminderDaysInputSchema(t),
            /** The Data protection contact, replaced whole (Church administrators); it can be changed, never cleared */
            dataProtectionContact: dataProtectionContactInputSchema(t),
        })
        .partial();

export type UpdateChurchInput = z.infer<ReturnType<typeof updateChurchSchema>>;

/** DELETE: the Church's name, typed as confirmation (surrounding spaces ignored, case kept). */
export const deleteChurchSchema = (t: ValidationT) => z.object({ name: z.string().trim().min(1, t("churchNameRequired")) });

export type DeleteChurchInput = z.infer<ReturnType<typeof deleteChurchSchema>>;
