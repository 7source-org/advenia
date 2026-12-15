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
export const MINISTRY_NOTE_MAX_LENGTH = 300;

export const ministryIconSchema = z.enum(MINISTRY_ICONS);
export const ministryColorSchema = z.enum(MINISTRY_COLORS);

/** Compact Ministry identity + visual appearance shared by Assignments, Swaps and Church Home cards. */
export const ministryAppearanceSchema = z.object({
    ministryId: z.uuid(),
    name: z.string(),
    icon: ministryIconSchema,
    color: ministryColorSchema,
});
export type MinistryAppearance = z.infer<typeof ministryAppearanceSchema>;

export function toMinistryAppearance(row: { id: string; name: string; icon: string; color: string }): MinistryAppearance {
    return {
        ministryId: row.id,
        name: row.name,
        icon: ministryIconSchema.parse(row.icon),
        color: ministryColorSchema.parse(row.color),
    };
}

export const ministrySchema = z.object({
    id: z.string(),
    /** Unique in its Church, ignoring case and surrounding spaces */
    name: z.string(),
    description: z.string().nullable(),
    /** A `lucide` icon name from the curated list */
    icon: ministryIconSchema,
    /** A palette key (shown in the app as a pair of theme colours) */
    color: ministryColorSchema,
    /** Shown in this Ministry's Assignment Notifications and reminders ("arrive 30 minutes early"); null = none */
    note: z.string().nullable(),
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
    note: z
        .string()
        .trim()
        .max(MINISTRY_NOTE_MAX_LENGTH, t("maxLength", { max: MINISTRY_NOTE_MAX_LENGTH }))
        .nullable(),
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

/**
 * Only the fields sent change; `description: null` (or blank) clears it. The note alone is also its leaders' to
 * change; every other field is the Church administrators'.
 */
export const updateMinistrySchema = (t: ValidationT) => {
    const fields = ministryFields(t);
    return z.object({
        name: fields.name.optional(),
        description: fields.description.transform((value) => value || null).optional(),
        icon: fields.icon.optional(),
        color: fields.color.optional(),
        /** Up to 300 characters, read when each Notification is sent; null (or blank) clears it */
        note: fields.note.transform((value) => value || null).optional(),
    });
};

/** The Ministry note form: its leaders and the Church administrators. */
export const ministryNoteSchema = (t: ValidationT) => z.object({ note: ministryFields(t).note.transform((value) => value || null) });

export type MinistryNoteInput = z.infer<ReturnType<typeof ministryNoteSchema>>;

export type UpdateMinistryInput = z.infer<ReturnType<typeof updateMinistrySchema>>;
export type UpdateMinistryFormValues = z.input<ReturnType<typeof updateMinistrySchema>>;

export const ministryBlockingServiceSchema = z.object({
    id: z.string(),
    name: z.string(),
    localDate: z.string(),
    startTime: z.string(),
    endTime: z.string(),
    endsNextDay: z.boolean(),
    timeZone: z.string(),
});

export const ministryBlockingSeriesSchema = z.object({
    id: z.string(),
    name: z.string(),
    weekday: z.number().int().min(1).max(7),
    startTime: z.string(),
    endTime: z.string(),
    endsNextDay: z.boolean(),
});

export const ministryDeletionBlockedDetailsSchema = z.object({
    services: z.array(ministryBlockingServiceSchema),
    series: z.array(ministryBlockingSeriesSchema),
    totalServices: z.number().int().nonnegative(),
    totalSeries: z.number().int().nonnegative(),
});

export type MinistryBlockingService = z.infer<typeof ministryBlockingServiceSchema>;
export type MinistryBlockingSeries = z.infer<typeof ministryBlockingSeriesSchema>;
export type MinistryDeletionBlockedDetails = z.infer<typeof ministryDeletionBlockedDetailsSchema>;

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
    /** A visible minor mark; omitted for adults and readers without access to it. */
    minor: z.boolean().optional().meta({
        description:
            "Read projections include true for minors when the caller is an administrator or Ministry leader; omitted for adults and other readers.",
    }),
    /** The leader's Person */
    personId: z.string(),
    name: z.string(),
    /** Photo URL (null: none) */
    photo: z.string().nullable(),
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
    /** Whether the caller may add and remove who serves in it (a Church administrator or one of its leaders) */
    canManagePeople: z.boolean(),
    /** Whether the caller serves in it */
    serving: z.boolean(),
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
    z.object({ personId: z.string(t("ministryLeaderRequired")).trim().min(1, t("ministryLeaderRequired")) });

export type NameMinistryLeaderInput = z.infer<ReturnType<typeof nameMinistryLeaderSchema>>;
export type NameMinistryLeaderFormValues = z.input<ReturnType<typeof nameMinistryLeaderSchema>>;

// ── Who serves in a Ministry ─────────────────────────────────────────────────

/** An active explicit Position selected for a Person serving in a Ministry. */
export const ministryPersonPositionSchema = z.object({
    id: z.string(),
    name: z.string(),
});

export type MinistryPersonPosition = z.infer<typeof ministryPersonPositionSchema>;

/**
 * A Person serving in a Ministry. Everyone linked to the Church sees name, photo and specific Positions; the Ministry's
 * leaders, the Church's administrators and the Instance administrator also see the contacts and whether the Person is
 * active (omitted, never null, for anyone else). Only managers (`ministry:manage-people`) see `hasNoActivePositions`.
 */
export const ministryPersonSchema = z.object({
    /** Only Church/Instance administrators and Ministry leaders see the minor mark. */
    minor: z.boolean().optional(),
    personId: z.string(),
    name: z.string(),
    /** Photo URL (null: none) */
    photo: z.string().nullable(),
    /** E.164; null = none */
    phone: z.string().nullable().optional(),
    email: z.email().nullable().optional(),
    /** false = deactivated in the Church: still serving, out of the list unless asked for (`filter=inactive`) */
    active: z.boolean().optional(),
    /** true = open to any Position of the Ministry; false = limited to selected Positions */
    allPositions: z.boolean(),
    /** Active selected explicit Positions (empty when `allPositions` is true) */
    positions: z.array(ministryPersonPositionSchema),
    /** Manager-only: true when `!allPositions`, zero selected Positions are active, and the Ministry has active explicit Positions */
    hasNoActivePositions: z.boolean().optional(),
    /** Manager-only: version of the serving record, sent back in `If-Match` (as an ETag) when editing Positions */
    updatedAt: z.date().optional(),
});

export type MinistryPerson = z.infer<typeof ministryPersonSchema>;

/** Candidates carry a visible minor mark too; webhook references remain names and photos. */
export const ministryPersonRefSchema = ministryLeaderSchema;

export type MinistryPersonRef = MinistryLeader;

/** Data of `ministry.person_added` and `ministry.person_removed`. */
export const ministryPersonEventSchema = z.object({ ministryId: z.string(), person: ministryPersonRefSchema });

export type MinistryPersonEvent = z.infer<typeof ministryPersonEventSchema>;

/** Who serves: the active (default) or, for its leaders and the Church's administrators, the inactive. */
export const MINISTRY_PEOPLE_FILTERS = ["active", "inactive"] as const;

export const listMinistryPeopleQuery = paginationQuery.extend({
    /** Case-insensitive match on the name (never the e-mail) */
    search: z.string().trim().min(1).max(100).optional(),
    filter: z.enum(MINISTRY_PEOPLE_FILTERS).default("active"),
});

export type ListMinistryPeopleQuery = z.infer<typeof listMinistryPeopleQuery>;

/** Who may be added: the Church's active Persons not serving in the Ministry yet, found by name. */
export const listPeopleCandidatesQuery = listLeaderCandidatesQuery;

export type ListPeopleCandidatesQuery = z.infer<typeof listPeopleCandidatesQuery>;

export const addMinistryPersonSchema = (t: ValidationT) =>
    z.object({ personId: z.string(t("ministryPersonRequired")).trim().min(1, t("ministryPersonRequired")) });

export type AddMinistryPersonInput = z.infer<ReturnType<typeof addMinistryPersonSchema>>;
export type AddMinistryPersonFormValues = z.input<ReturnType<typeof addMinistryPersonSchema>>;

export const updateMinistryPersonPositionsSchema = (t: ValidationT) =>
    z.discriminatedUnion("allPositions", [
        z.object({
            allPositions: z.literal(true),
        }),
        z.object({
            allPositions: z.literal(false),
            positionIds: z
                .array(z.string().trim().min(1))
                .min(1, t("ministryPersonPositionsRequired"))
                .transform((ids) => [...new Set(ids)]),
        }),
    ]);

export type UpdateMinistryPersonPositionsInput = z.infer<ReturnType<typeof updateMinistryPersonPositionsSchema>>;
export type UpdateMinistryPersonPositionsFormValues = z.input<ReturnType<typeof updateMinistryPersonPositionsSchema>>;
