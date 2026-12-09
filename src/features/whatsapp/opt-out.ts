import type { Prisma } from "@prisma/client";
import { notificationLocale } from "@/features/notifications/send";
import { effectiveIdentity } from "@/features/persons/service";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { db, notDeleted } from "@/lib/db";
import { activeGuardianLink, resolveWhatsAppPreference } from "./channel-preference";
import { personIdOfWhatsAppOptOut } from "./opt-out-token";
import type { WhatsAppOptOut } from "./schemas";

const linkNotFound = () => ApiError.notFound("This WhatsApp opt-out link is not valid", "WHATSAPP_OPT_OUT_NOT_FOUND");

function personProvedBy(actor: Actor | null, token: string) {
    if (actor?.via === "apiKey") {
        throw ApiError.forbidden("This link is for the person who received it", "SESSION_REQUIRED");
    }
    const personId = personIdOfWhatsAppOptOut(token);
    if (!personId) throw linkNotFound();
    return personId;
}

async function viewOf(personId: string, client: Prisma.TransactionClient = db): Promise<WhatsAppOptOut> {
    const identity = await effectiveIdentity(personId, client);
    if (!identity) throw linkNotFound();
    const link = await client.link.findFirst({
        where: { personId, church: notDeleted },
        orderBy: [{ active: "desc" }, { createdAt: "asc" }, { id: "asc" }],
        select: { church: { select: { defaultLanguage: true } } },
    });
    const guardian =
        identity.receiveWhatsApp === null && !!identity.phone
            ? await client.link.findFirst({ where: { personId, ...activeGuardianLink }, select: { id: true } })
            : null;
    return {
        language: notificationLocale(identity.language, link?.church.defaultLanguage ?? ""),
        person: { name: identity.name },
        receiveWhatsApp: resolveWhatsAppPreference(identity.receiveWhatsApp, identity.phone, !!guardian),
        optedOut: identity.receiveWhatsApp === false,
    };
}

export async function getWhatsAppOptOut(actor: Actor | null, token: string): Promise<WhatsAppOptOut> {
    return viewOf(personProvedBy(actor, token));
}

export async function confirmWhatsAppOptOut(actor: Actor | null, token: string): Promise<WhatsAppOptOut> {
    const id = personProvedBy(actor, token);
    return db.$transaction(async (tx) => {
        const { count } = await tx.person.updateMany({
            where: { id, OR: [{ receiveWhatsApp: null }, { receiveWhatsApp: true }] },
            data: { receiveWhatsApp: false },
        });
        const view = await viewOf(id, tx);
        if (count) {
            await audit(
                {
                    action: "person.whatsapp-off",
                    entity: "person",
                    entityId: id,
                    metadata: { via: "whatsappOptOut" },
                },
                tx,
            );
        }
        return view;
    });
}
