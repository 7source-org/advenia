"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import {
    type UpdateWebhookEndpointInput,
    type WebhookEndpointInput,
    updateWebhookEndpointSchema,
    webhookEndpointInputSchema,
} from "@/features/webhooks/schemas";
import {
    createWebhookEndpoint,
    deleteWebhookEndpoint,
    redeliverWebhook,
    sendTestWebhook,
    updateWebhookEndpoint,
} from "@/features/webhooks/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

export async function createWebhookAction(input: WebhookEndpointInput) {
    return runAction(async () => {
        const actor = await requireActor();
        const created = await createWebhookEndpoint(actor, webhookEndpointInputSchema(await getTranslations("Validation")).parse(input));
        revalidatePath("/webhooks");
        return { secret: created.secret };
    });
}

export async function updateWebhookAction(id: string, input: UpdateWebhookEndpointInput) {
    return runAction(async () => {
        const actor = await requireActor();
        await updateWebhookEndpoint(actor, id, updateWebhookEndpointSchema(await getTranslations("Validation")).parse(input));
        revalidatePath("/webhooks", "layout");
    });
}

export async function deleteWebhookAction(id: string) {
    return runAction(async () => {
        await deleteWebhookEndpoint(await requireActor(), id);
        revalidatePath("/webhooks");
    });
}

export async function sendTestWebhookAction(id: string) {
    return runAction(async () => {
        await sendTestWebhook(await requireActor(), id);
        revalidatePath(`/webhooks/${id}`);
    });
}

export async function redeliverWebhookAction(endpointId: string, deliveryId: string) {
    return runAction(async () => {
        await redeliverWebhook(await requireActor(), endpointId, deliveryId);
        revalidatePath(`/webhooks/${endpointId}`);
    });
}
