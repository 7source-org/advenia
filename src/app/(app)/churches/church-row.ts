import type { ChurchListItem } from "@/features/churches/schemas";

/** A row of the Church list: only what its table and its actions use, with its version (updatedAt) as ISO. */
export type ChurchRow = Pick<
    ChurchListItem,
    | "id"
    | "name"
    | "slug"
    | "country"
    | "active"
    | "createdAt"
    | "activePersonCount"
    | "administratorCount"
    | "importedAt"
    | "importActivatedAt"
    | "whatsApp"
> & { updatedAt: string };

/** Names every field it sends: spreading the Church would carry its data protection contact along. */
export const toChurchRow = (church: ChurchListItem): ChurchRow => ({
    id: church.id,
    name: church.name,
    slug: church.slug,
    country: church.country,
    active: church.active,
    createdAt: church.createdAt,
    updatedAt: church.updatedAt.toISOString(),
    activePersonCount: church.activePersonCount,
    administratorCount: church.administratorCount,
    importedAt: church.importedAt,
    importActivatedAt: church.importActivatedAt,
    whatsApp: church.whatsApp && { provider: church.whatsApp.provider, status: church.whatsApp.status },
});
