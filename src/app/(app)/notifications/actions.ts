"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { markAllNotificationsRead, markNotificationRead } from "@/features/notifications/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

export async function markNotificationReadAction(id: string) {
    return runAction(async () => {
        const actor = await requireActor();
        await markNotificationRead(actor, z.string().min(1).parse(id));
        // The bell lives in the shell: every page shows it
        revalidatePath("/", "layout");
    });
}

export async function markAllNotificationsReadAction() {
    return runAction(async () => {
        const actor = await requireActor();
        const result = await markAllNotificationsRead(actor);
        revalidatePath("/", "layout");
        return result;
    });
}
