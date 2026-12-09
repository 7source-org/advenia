"use server";

import { confirmWhatsAppOptOut } from "@/features/whatsapp/service";
import { runAction } from "@/lib/action";

export async function confirmWhatsAppOptOutAction(token: string) {
    return runAction(() => confirmWhatsAppOptOut(null, token), { rateLimit: { points: 30, duration: 60, scope: "whatsapp-opt-out" } });
}
