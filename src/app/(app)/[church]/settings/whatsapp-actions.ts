"use server";

import { revalidatePath } from "next/cache";
import { resolveChurchContext } from "@/features/churches/service";
import { updateChurchWhatsAppSettingsSchema, type UpdateChurchWhatsAppSettings } from "@/features/whatsapp/schemas";
import { getChurchWhatsAppSettings, startEvolutionPairing, updateChurchWhatsAppSettings } from "@/features/whatsapp/service";
import { runAction } from "@/lib/action";
import { recordVersionSchema } from "@/lib/api/concurrency";
import { requireActor } from "@/lib/auth";

export async function saveChurchWhatsAppSettings(churchId: string, input: UpdateChurchWhatsAppSettings, version: string) {
    return runAction(async () => {
        const settings = await updateChurchWhatsAppSettings(
            await resolveChurchContext(await requireActor(), { id: churchId }),
            updateChurchWhatsAppSettingsSchema.parse(input),
            recordVersionSchema.parse(version),
        );
        revalidatePath("/churches");
        return { ...settings, updatedAt: settings.updatedAt.toISOString() };
    });
}

export async function beginEvolutionPairing(churchId: string, version: string) {
    return runAction(async () => {
        const settings = await startEvolutionPairing(
            await resolveChurchContext(await requireActor(), { id: churchId }),
            recordVersionSchema.parse(version),
        );
        return { ...settings, updatedAt: settings.updatedAt.toISOString() };
    });
}

export async function readChurchWhatsAppSettings(churchId: string) {
    return runAction(async () => {
        const settings = await getChurchWhatsAppSettings(await resolveChurchContext(await requireActor(), { id: churchId }));
        return { ...settings, updatedAt: settings.updatedAt.toISOString() };
    });
}
