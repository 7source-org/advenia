import { metaConnection, evolutionConnection } from "@/features/assistant/whatsapp-routing";
import { setTimeout as wait } from "node:timers/promises";
import { db, notDeleted } from "@/lib/db";
import { consumeQuota } from "@/lib/rate-limit";
import { sendMetaText, sendMetaTemplate } from "@/lib/integrations/meta/client";
import { sendEvolutionText } from "@/lib/integrations/evolution/client";
import { readEvolutionSettings, evolutionName } from "@/features/whatsapp/evolution-settings";
import { readMetaSettings, metaAvailable } from "@/features/whatsapp/meta-settings";
import { metaTemplateAvailability } from "@/features/whatsapp/meta-availability";
import { digest } from "@/features/notifications/whatsapp-attempt";
import { whatsAppRecipients } from "@/features/notifications/whatsapp-recipient";
import { effectiveIdentity } from "@/features/persons/service";
import type { Inbound } from "./whatsapp-inbound";
import { chatLink, type Setting } from "./setting";
import type { Actor } from "@/lib/auth";

export type Destination = {
    actor: Actor;
    setting: Setting;
    personId: string;
    threadId: string;
};

export async function transport({ connection, churchId }: Inbound) {
    if (churchId) {
        const { serverUrl, apiKey, enabled } = await readEvolutionSettings();
        if (!enabled || !serverUrl || !apiKey || connection !== evolutionConnection(churchId, digest(serverUrl, churchId))) return;
        if (
            !(await db.church.findFirst({
                where: { id: churchId, ...notDeleted, active: true, whatsappProvider: "evolution" },
                select: { id: true },
            }))
        )
            return;
        return { name: evolutionName(churchId), serverUrl, apiKey };
    }
    const meta = await readMetaSettings();
    const { phoneNumberId, businessAccountId, accessToken } = meta;
    if (
        metaAvailable(meta) &&
        businessAccountId &&
        phoneNumberId &&
        accessToken &&
        connection === metaConnection(businessAccountId, phoneNumberId)
    )
        return { phoneNumberId, accessToken };
}

// Only a matching, current authorization and an approved Utility variant can open a new window.
async function notify(sender: { phoneNumberId: string; accessToken: string }, phone: string, target: Destination) {
    const {
        personId,
        setting: { locale, access },
    } = target;
    const identity = await effectiveIdentity(personId);
    if (!identity) return;
    const recipients = await whatsAppRecipients(db, access.churchId, [identity]);
    if (!recipients.get(personId)?.some((r) => r.recipient === "person" && r.phone === phone)) return;
    const template = await metaTemplateAvailability("assistant_result", locale);
    if (template.sendable)
        return sendMetaTemplate(sender, {
            to: phone,
            name: template.metaName,
            language: template.metaLanguage,
            params: { church: access.churchName },
            callbackData: crypto.randomUUID(),
        });
}

export async function deliver(input: Inbound, parts: string[], target?: Destination, check?: () => Promise<boolean>) {
    const deadline = performance.now() + 15000;
    for (const [i, text] of parts.entries()) {
        if (i) await wait(350);
        for (let attempt = 0; attempt < 3; attempt++) {
            if (attempt) await wait(500 * 2 ** attempt);
            if (!(await paced(input.connection, deadline))) return false;
            // A group's thread has its own, slower pace beside the connection's.
            if (input.to && !(await paced("group:" + input.groupId, deadline, 3, 5))) return false;
            const sender = await transport(input);
            // Groups are on EvolutionAPI only.
            if (!sender || (input.to && sender.name === undefined) || (check && !(await check()))) return false;
            if (target) await chatLink(target.actor, target.setting.access.id);
            if (sender.phoneNumberId) {
                const last = target ? await lastInbound(target.threadId) : input.at;
                if (Date.now() - last >= 86400000) {
                    const notice = target && (await notify(sender, input.phone, target));
                    if (notice?.status === "rejected" && notice.transient && attempt < 2) continue;
                    return false;
                }
            }
            const result =
                sender.name !== undefined
                    ? await sendEvolutionText(sender, sender.name, input.to ?? input.phone, text)
                    : await sendMetaText(sender, input.phone, text);
            if (result.status === "accepted") break;
            if (result.status !== "rejected" || !result.transient || attempt === 2) return false;
        }
    }
    return true;
}
async function lastInbound(id: string) {
    const thread = await db.assistantThread.findUnique({ where: { id }, select: { inboundAt: true } });
    return thread?.inboundAt.getTime() ?? 0;
}
async function paced(key: string, deadline: number, points = 5, duration = 1) {
    while (performance.now() < deadline) {
        const seconds = await consumeQuota("assistant-out:" + key, { points, duration });
        if (seconds === null) return true;
        if (performance.now() + seconds * 1000 > deadline) return false;
        await wait(seconds * 1000);
    }
    return false;
}
