"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { resolveChurchContext } from "@/features/churches/service";
import { resendDeliveryLogEntry } from "@/features/notifications/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

const resendParams = z.object({ churchId: z.string(), deliveryId: z.uuid() });

/** Resends a Delivery log entry to its Person, as its Assignments stand now. */
export async function resendDeliveryAction(churchId: string, deliveryId: string) {
    return runAction(async () => {
        const params = resendParams.parse({ churchId, deliveryId });
        const context = await resolveChurchContext(await requireActor(), { id: params.churchId });
        const result = await resendDeliveryLogEntry(context, params.deliveryId);
        revalidatePath(`/${context.church.slug}/delivery-log`);
        return result;
    });
}
