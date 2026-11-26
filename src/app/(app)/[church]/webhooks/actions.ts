"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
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

const churchContext = async (churchId: string) => resolveChurchContext(await requireActor(), { id: churchId });

export async function createWebhookAction(churchId: string, input: WebhookEndpointInput) {
    return runAction(async () => {
        const context = await churchContext(churchId);
        const created = await createWebhookEndpoint(context, webhookEndpointInputSchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}/webhooks`);
        return { secret: created.secret };
    });
}

/** `version` = the endpoint's updatedAt when the screen loaded: fails with STALE_RESOURCE if someone changed it since. */
export async function updateWebhookAction(churchId: string, id: string, input: UpdateWebhookEndpointInput, version: string) {
    return runAction(async () => {
        const context = await churchContext(churchId);
        const parsed = updateWebhookEndpointSchema(await getTranslations("Validation")).parse(input);
        await updateWebhookEndpoint(context, id, parsed, new Date(version));
        revalidatePath(`/${context.church.slug}/webhooks`, "layout");
    });
}

export async function deleteWebhookAction(churchId: string, id: string) {
    return runAction(async () => {
        const context = await churchContext(churchId);
        await deleteWebhookEndpoint(context, id);
        revalidatePath(`/${context.church.slug}/webhooks`);
    });
}

export async function sendTestWebhookAction(churchId: string, id: string) {
    return runAction(async () => {
        const context = await churchContext(churchId);
        await sendTestWebhook(context, id);
        revalidatePath(`/${context.church.slug}/webhooks/${id}`);
    });
}

export async function redeliverWebhookAction(churchId: string, endpointId: string, deliveryId: string) {
    return runAction(async () => {
        const context = await churchContext(churchId);
        await redeliverWebhook(context, endpointId, deliveryId);
        revalidatePath(`/${context.church.slug}/webhooks/${endpointId}`);
    });
}
