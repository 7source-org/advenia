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
        description: fields.description.transform((value) => value || null).optional(),
        icon: fields.icon.optional(),
        color: fields.color.optional(),
    });
};

export type UpdateMinistryInput = z.infer<ReturnType<typeof updateMinistrySchema>>;
export type UpdateMinistryFormValues = z.input<ReturnType<typeof updateMinistrySchema>>;

// ── Catalogue of default Ministries ──────────────────────────────────────────

/** The keys of the eight default Ministries, in the order they are offered. */
export const MINISTRY_CATALOG_KEYS = [
    "sound",
    "music",
    "welcome",
    "preaching",
    "cleaning",
    "sabbath-school",
    "deacons",
    "deaconesses",
] as const;

export type MinistryCatalogKey = (typeof MINISTRY_CATALOG_KEYS)[number];

/**
 * Icon and colour of each default Ministry. Names are translations (`MinistryCatalog.<key>` in `messages/*.json`),
 * resolved in the Church's default language when the Ministry is added and then stored as plain text.
 */
export const MINISTRY_CATALOG: Record<MinistryCatalogKey, { icon: MinistryIcon; color: MinistryColor }> = {
    sound: { icon: "audio-lines", color: "slate" },
    music: { icon: "music", color: "violet" },
    welcome: { icon: "door-open", color: "amber" },
    preaching: { icon: "book-open", color: "blue" },
    cleaning: { icon: "sparkles", color: "teal" },
    "sabbath-school": { icon: "graduation-cap", color: "green" },
    deacons: { icon: "hand-helping", color: "orange" },
    deaconesses: { icon: "heart-handshake", color: "rose" },
};

/** A default Ministry, named in the Church's default language. */
export const ministryCatalogEntrySchema = z.object({
    key: z.enum(MINISTRY_CATALOG_KEYS),
    name: z.string(),
    icon: z.enum(MINISTRY_ICONS),
    color: z.enum(MINISTRY_COLORS),
    /** false = a Ministry of the Church (not deleted) already has this name, ignoring case and surrounding spaces */
    available: z.boolean(),
});

export type MinistryCatalogEntry = z.infer<typeof ministryCatalogEntrySchema>;

/** Catalogue keys, each kept once, in catalogue order. */
export const ministryCatalogKeysSchema = (t: ValidationT) =>
    z
        .array(z.enum(MINISTRY_CATALOG_KEYS, t("ministryCatalogKeyInvalid")))
        .transform((keys) => MINISTRY_CATALOG_KEYS.filter((key) => keys.includes(key)));

/** Add from the catalogue: at least one entry, each available to the Church. */
export const addFromMinistryCatalogSchema = (t: ValidationT) =>
    z.object({ keys: ministryCatalogKeysSchema(t).refine((keys) => keys.length > 0, t("ministryCatalogKeysRequired")) });

export type AddFromMinistryCatalogInput = z.infer<ReturnType<typeof addFromMinistryCatalogSchema>>;
export type AddFromMinistryCatalogFormValues = z.input<ReturnType<typeof addFromMinistryCatalogSchema>>;

// ── Ministry leaders ─────────────────────────────────────────────────────────

/** A Ministry leader as everyone linked to the Church sees them: name and photo only, never contact details. */
export const ministryLeaderSchema = z.object({
    /** The leader's login (user) id */
    id: z.string(),
    name: z.string(),
    /** Profile picture URL (null: none) */
    image: z.string().nullable(),
});

export type MinistryLeader = z.infer<typeof ministryLeaderSchema>;

/** A Ministry in the Church's list: with its leaders and the viewer's standing in it. */
export const ministryListItemSchema = ministrySchema.extend({
    /** Its leaders, by name */
    leaders: z.array(ministryLeaderSchema),
    /** Whether the caller leads it */
    leading: z.boolean(),
    /** Whether the caller may name and remove its leaders (a Church administrator or one of its leaders) */
    canManageLeaders: z.boolean(),
});

export type MinistryListItem = z.infer<typeof ministryListItemSchema>;

/** Data of `ministry.leader_added` and `ministry.leader_removed`. */
export const ministryLeaderEventSchema = z.object({ ministryId: z.string(), leader: ministryLeaderSchema });

export type MinistryLeaderEvent = z.infer<typeof ministryLeaderEventSchema>;

export const listMinistryLeadersQuery = paginationQuery;

export type ListMinistryLeadersQuery = z.infer<typeof listMinistryLeadersQuery>;

/** Who may be named leader: the Church's active Links not leading the Ministry yet, by name. */
export const listLeaderCandidatesQuery = paginationQuery.extend({
    /** Case-insensitive match on the name (never the e-mail) */
    search: z.string().trim().min(1).max(100).optional(),
});

export type ListLeaderCandidatesQuery = z.infer<typeof listLeaderCandidatesQuery>;

export const nameMinistryLeaderSchema = (t: ValidationT) =>
    z.object({ userId: z.string(t("ministryLeaderRequired")).trim().min(1, t("ministryLeaderRequired")) });

export type NameMinistryLeaderInput = z.infer<ReturnType<typeof nameMinistryLeaderSchema>>;
export type NameMinistryLeaderFormValues = z.input<ReturnType<typeof nameMinistryLeaderSchema>>;
