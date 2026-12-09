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

/** Enabling requires every credential, and a credential cannot be cleared while enabled: enabled means usable. */
export const metaAvailable = (settings: Pick<MetaSettingsRow, "enabled">) => settings.enabled;
