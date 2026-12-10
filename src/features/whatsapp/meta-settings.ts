import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

export const META_SETTINGS_ID = "meta";
export const initialMetaSettings = {
    enabled: false,
    businessAccountId: null,
    phoneNumberId: null,
    displayPhoneNumber: null,
    accessToken: null,
    appSecret: null,
    verifyToken: null,
    incidentAt: null,
    updatedAt: new Date(0),
};

export type MetaSettingsRow = {
    enabled: boolean;
    businessAccountId: string | null;
    phoneNumberId: string | null;
    displayPhoneNumber: string | null;
    accessToken: string | null;
    appSecret: string | null;
    verifyToken: string | null;
    /** Since when Meta refuses the shared credentials or account; null: none */
    incidentAt: Date | null;
    updatedAt: Date;
};

export const metaSettingsSelect = {
    enabled: true,
    businessAccountId: true,
    phoneNumberId: true,
    displayPhoneNumber: true,
    accessToken: true,
    appSecret: true,
    verifyToken: true,
    incidentAt: true,
    updatedAt: true,
} satisfies Prisma.MetaSettingsSelect;

/** The singleton, secrets included: only this feature's service and the provider client may read them. */
export async function readMetaSettings(client: Prisma.TransactionClient = db): Promise<MetaSettingsRow> {
    return (
        (await client.metaSettings.findUnique({
            where: { id: META_SETTINGS_ID },
            select: metaSettingsSelect,
        })) ?? initialMetaSettings
    );
}

/**
 * Enabling requires every credential, and a credential cannot be cleared while enabled: enabled means usable, until
 * Meta refuses the credentials or account (an open incident), which makes Meta unavailable to every Church.
 */
export const metaAvailable = (settings: Pick<MetaSettingsRow, "enabled" | "incidentAt">) => settings.enabled && !settings.incidentAt;
