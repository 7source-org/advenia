import type { Ministry } from "@/features/ministries/schemas";

/** What the actions of a Ministry's card use, with its version (updatedAt) as ISO, sent back to update it safely. */
export type MinistryRow = Pick<Ministry, "id" | "name" | "description" | "icon" | "color"> & { updatedAt: string };

/** Names every field it sends: spreading the Ministry would carry its leaders and their photos along. */
export const toMinistryRow = ({ id, name, description, icon, color, updatedAt }: Ministry): MinistryRow => ({
    ...{ id, name, description, icon, color },
    updatedAt: updatedAt.toISOString(),
});
