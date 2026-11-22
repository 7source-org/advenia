"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { type CreateApiKeyInput, createApiKeySchema } from "@/features/api-keys/schemas";
import { createApiKey, revokeApiKey } from "@/features/api-keys/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

// Server Actions are thin adapters: resolve the actor, validate in the user's language, call the service.

export async function createApiKeyAction(input: CreateApiKeyInput) {
    return runAction(async () => {
        const actor = await requireActor();
        const data = createApiKeySchema(await getTranslations("Validation")).parse(input);
        const created = await createApiKey(actor, data);
        revalidatePath("/api-keys");
        return created;
    });
}

export async function revokeApiKeyAction(id: string) {
    return runAction(async () => {
        const actor = await requireActor();
        await revokeApiKey(actor, id);
        revalidatePath("/api-keys");
    });
}
