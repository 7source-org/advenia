import type { useTranslations } from "next-intl";
import { z } from "zod";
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
    createdAt: z.date(),
    updatedAt: z.date(),
});

export type Church = z.infer<typeof churchSchema>;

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

/** Create: the Instance administrator gives every required setting. */
export const createChurchSchema = (t: ValidationT) =>
    z.object({
        name: z
            .string()
            .trim()
            .min(2, t("churchNameRequired"))
            .max(100, t("maxLength", { max: 100 })),
        slug: slugSchema(t),
        country: z.string().refine(isCountry, t("countryRequired")),
        timeZone: z.string().refine(isTimeZone, t("timeZoneRequired")),
        defaultLanguage: z.enum(locales, t("languageRequired")),
    });

export type CreateChurchInput = z.infer<ReturnType<typeof createChurchSchema>>;
