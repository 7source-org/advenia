import type { useTranslations } from "next-intl";
import { z } from "zod";
import { paginationQuery } from "@/lib/api/pagination";

// Contract of the ministries feature (a Church's Ministries) — service, API, UI and OpenAPI. Safe to import in client
// components: the icon and colour pickers read the lists below.

type ValidationT = ReturnType<typeof useTranslations<"Validation">>;

/**
 * The curated `lucide` icons a Ministry may show (kebab-case `lucide` names), suited to church service: the default
 * catalogue's eight, the generic `users` (the default) and others a Church commonly organises.
 */
export const MINISTRY_ICONS = [
    "users",
    "audio-lines",
    "music",
    "door-open",
    "book-open",
    "sparkles",
    "graduation-cap",
    "hand-helping",
    "heart-handshake",
    "mic",
    "guitar",
    "video",
    "camera",
    "megaphone",
    "baby",
    "hand-heart",
    "heart",
    "book-heart",
    "church",
    "globe",
    "tent",
    "stethoscope",
    "utensils",
    "flower-2",
] as const;

export type MinistryIcon = (typeof MINISTRY_ICONS)[number];

export const DEFAULT_MINISTRY_ICON: MinistryIcon = "users";

/**
 * The palette of a Ministry, in hue order: a new Ministry gets the first one no other Ministry of the Church uses.
 * Each key is a pair of theme tokens (`ministry-<key>-soft`, `ministry-<key>-ink`, src/app/theme.css).
 */
export const MINISTRY_COLORS = [
    "red",
    "orange",
    "amber",
    "yellow",
    "lime",
    "green",
    "teal",
    "cyan",
    "sky",
    "blue",
    "indigo",
    "violet",
    "fuchsia",
    "rose",
    "slate",
] as const;

export type MinistryColor = (typeof MINISTRY_COLORS)[number];

export const MINISTRY_NAME_MAX_LENGTH = 60;
export const MINISTRY_DESCRIPTION_MAX_LENGTH = 300;

export const ministrySchema = z.object({
    id: z.string(),
    /** Unique in its Church, ignoring case and surrounding spaces */
    name: z.string(),
    description: z.string().nullable(),
    /** A `lucide` icon name from the curated list */
    icon: z.enum(MINISTRY_ICONS),
    /** A palette key (shown in the app as a pair of theme colours) */
    color: z.enum(MINISTRY_COLORS),
    createdAt: z.date(),
    updatedAt: z.date(),
});

export type Ministry = z.infer<typeof ministrySchema>;

export const listMinistriesQuery = paginationQuery.extend({
    /** Case-insensitive match on the name */
    search: z.string().trim().min(1).max(100).optional(),
});

export type ListMinistriesQuery = z.infer<typeof listMinistriesQuery>;

const ministryFields = (t: ValidationT) => ({
    name: z
        .string()
        .trim()
        .min(1, t("ministryNameRequired"))
        .max(MINISTRY_NAME_MAX_LENGTH, t("maxLength", { max: MINISTRY_NAME_MAX_LENGTH })),
    /** Blank means none */
    description: z
        .string()
        .trim()
        .max(MINISTRY_DESCRIPTION_MAX_LENGTH, t("maxLength", { max: MINISTRY_DESCRIPTION_MAX_LENGTH }))
        .nullable(),
    icon: z.enum(MINISTRY_ICONS, t("ministryIconInvalid")),
    color: z.enum(MINISTRY_COLORS, t("ministryColorInvalid")),
});

export const createMinistrySchema = (t: ValidationT) => {
    const fields = ministryFields(t);
    return z.object({
        name: fields.name,
        description: fields.description.optional().transform((value) => value || null),
        /** Default: `users` */
        icon: fields.icon.default(DEFAULT_MINISTRY_ICON),
        /** Default: the first colour, in palette order, no other Ministry of the Church uses (the first one when all are) */
        color: fields.color.optional(),
    });
};

export type CreateMinistryInput = z.infer<ReturnType<typeof createMinistrySchema>>;
/** Before parsing (what a form holds / a client sends) */
export type CreateMinistryFormValues = z.input<ReturnType<typeof createMinistrySchema>>;

/** Only the fields sent change; `description: null` (or blank) clears it. */
export const updateMinistrySchema = (t: ValidationT) => {
    const fields = ministryFields(t);
    return z.object({
        name: fields.name.optional(),
        description: fields.description.optional().transform((value) => (value === undefined ? undefined : value || null)),
        icon: fields.icon.optional(),
        color: fields.color.optional(),
    });
};

export type UpdateMinistryInput = z.infer<ReturnType<typeof updateMinistrySchema>>;
export type UpdateMinistryFormValues = z.input<ReturnType<typeof updateMinistrySchema>>;
