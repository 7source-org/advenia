import type { useTranslations } from "next-intl";
import { z } from "zod";
import { ministryCatalogKeysSchema } from "@/features/ministries/schemas";
import { dataProtectionContactInputSchema, dataProtectionContactSchema } from "@/features/privacy/schemas";
import { locales } from "@/i18n/config";
import { isCountry } from "@/i18n/countries";
import { isTimeZone } from "@/i18n/time-zone";
import { paginationQuery, sortQuery } from "@/lib/api/pagination";
import { SLUG_MAX_LENGTH, isReservedSlug, isValidSlug } from "./slug";

// Contract of the churches feature — used by the service, the API routes and the OpenAPI documentation.

type ValidationT = ReturnType<typeof useTranslations<"Validation">>;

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
    /** Who answers its people about their data (null: not set yet; required to publish the Privacy notice) */
    dataProtectionContact: dataProtectionContactSchema.nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
});

export type Church = z.infer<typeof churchSchema>;

/** A Church in the Church list. */
export const churchListItemSchema = churchSchema.extend({
    /** Active Church administrators — 0 means the Church needs one named */
    administratorCount: z.number().int(),
});

export type ChurchListItem = z.infer<typeof churchListItemSchema>;

/** One of the caller's own Churches (`GET /api/v1/me/church-contexts`). */
export const myChurchSchema = churchSchema.extend({
    /** Whether the caller is one of its Church administrators */
    churchAdministrator: z.boolean(),
    /** Whether the caller leads at least one of its Ministries (then sees and registers its people) */
    ministryLeader: z.boolean(),
    /** When the caller last opened it (null: never) — the most recent is where they land after signing in */
    lastUsedAt: z.date().nullable(),
});

export type MyChurch = z.infer<typeof myChurchSchema>;

/** One of the caller's Links, as their account export lists it. */
export const myLinkSchema = z.object({
    churchId: z.string(),
    churchName: z.string(),
    /** Whether they are one of its Church administrators */
    churchAdministrator: z.boolean(),
    /** false = their Link was deactivated: no access to that Church */
    active: z.boolean(),
    linkedAt: z.date(),
    /** Free text the Church keeps about them (elder, deaconess...), granting nothing */
    churchOffice: z.string().nullable(),
    /** Whether the Church marks them as a Guest, and where from */
    guest: z.boolean(),
    guestFrom: z.string().nullable(),
    /** The Ministries of that Church they lead (not deleted), by name */
    ledMinistries: z.array(z.object({ id: z.string(), name: z.string() })),
    /** The Ministries of that Church they serve in (not deleted), by name */
    servedMinistries: z.array(z.object({ id: z.string(), name: z.string() })),
});

export type MyLink = z.infer<typeof myLinkSchema>;

export const myChurchesQuery = paginationQuery.extend({
    sort: sortQuery(["name", "createdAt"], "name:asc"),
});

export type MyChurchesQuery = z.infer<typeof myChurchesQuery>;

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
            /** The Data protection contact, replaced whole (Church administrators); it can be changed, never cleared */
            dataProtectionContact: dataProtectionContactInputSchema(t),
        })
        .partial();

export type UpdateChurchInput = z.infer<ReturnType<typeof updateChurchSchema>>;

/** DELETE: the Church's name, typed as confirmation (surrounding spaces ignored, case kept). */
export const deleteChurchSchema = (t: ValidationT) => z.object({ name: z.string().trim().min(1, t("churchNameRequired")) });

export type DeleteChurchInput = z.infer<ReturnType<typeof deleteChurchSchema>>;
