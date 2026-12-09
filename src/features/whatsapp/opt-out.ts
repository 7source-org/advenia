import type { Prisma } from "@prisma/client";
import { notificationLocale } from "@/features/notifications/send";
import { effectiveIdentity } from "@/features/persons/service";
import { ApiError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/auth";
import { db, notDeleted } from "@/lib/db";
import { activeGuardianLink, resolveWhatsAppPreference } from "./channel-preference";
import { type GuardianOfLink, linkOfGuardianWhatsAppOptOut, personIdOfWhatsAppOptOut } from "./opt-out-token";
import type { WhatsAppOptOut } from "./schemas";

const linkNotFound = () => ApiError.notFound("This WhatsApp opt-out link is not valid", "WHATSAPP_OPT_OUT_NOT_FOUND");

type GuardianHolder = { personId: string; guardianOf: string; isCurrent: (guardian: GuardianOfLink) => boolean };
type OptOutHolder = { personId: string; guardianOf?: undefined } | GuardianHolder;

/** The Person a token stops, or the Church whose Link's Guardian number it removes from a minor's destinations. */
function holderProvedBy(actor: Actor | null, token: string): OptOutHolder {
    if (actor?.via === "apiKey") {
        throw ApiError.forbidden("This link is for the person who received it", "SESSION_REQUIRED");
    }
    const personId = personIdOfWhatsAppOptOut(token);
    if (personId) return { personId };
    const guardian = linkOfGuardianWhatsAppOptOut(token);
    if (!guardian) throw linkNotFound();
    return { personId: guardian.personId, guardianOf: guardian.churchId, isCurrent: guardian.isCurrent };
}

/** The active Link whose current Guardian (name and number) the token was made for. */
async function guardianLinkOf(holder: GuardianHolder, client: Prisma.TransactionClient) {
    const link = await client.link.findFirst({
        where: { personId: holder.personId, churchId: holder.guardianOf, active: true, church: notDeleted, guardianName: { not: null } },
        select: {
            id: true,
            guardianName: true,
            guardianPhone: true,
            whatsAppToMinor: true,
            whatsAppToGuardian: true,
            church: { select: { defaultLanguage: true } },
        },
    });
    return link && holder.isCurrent(link) ? link : null;
}

/** A Guardian stops their copies of the minor's messages in one Church: the minor's own number is the Guardian's choice too. */
async function guardianViewOf(holder: GuardianHolder, client: Prisma.TransactionClient = db): Promise<WhatsAppOptOut> {
    const identity = await effectiveIdentity(holder.personId, client);
    const link = await guardianLinkOf(holder, client);
    if (!identity || !link) throw linkNotFound();
    return {
        language: notificationLocale(null, link.church.defaultLanguage),
        person: { name: identity.name },
        receiveWhatsApp: link.whatsAppToGuardian,
        optedOut: !link.whatsAppToGuardian,
        guardian: true,
    };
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
        guardian: false,
    };
}

export async function getWhatsAppOptOut(actor: Actor | null, token: string): Promise<WhatsAppOptOut> {
    const holder = holderProvedBy(actor, token);
    return holder.guardianOf ? guardianViewOf(holder) : viewOf(holder.personId);
}

export async function confirmWhatsAppOptOut(actor: Actor | null, token: string): Promise<WhatsAppOptOut> {
    const holder = holderProvedBy(actor, token);
    if (holder.guardianOf) return confirmGuardianOptOut(holder);
    const id = holder.personId;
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

async function confirmGuardianOptOut(holder: GuardianHolder): Promise<WhatsAppOptOut> {
    return db.$transaction(async (tx) => {
        // Serialised with a Guardian change on the same Link: the token acts only for the Guardian current at the write
        await tx.$executeRaw`SELECT 1 FROM "link" WHERE "personId" = ${holder.personId} AND "churchId" = ${holder.guardianOf} FOR UPDATE`;
        const link = await guardianLinkOf(holder, tx);
        if (!link) throw linkNotFound();
        const { count } = await tx.link.updateMany({
            where: { id: link.id, whatsAppToGuardian: true },
            data: { whatsAppToGuardian: false },
        });
        const view = await guardianViewOf(holder, tx);
        if (count) {
            await audit(
                {
                    action: "person.whatsapp-destinations",
                    entity: "person",
                    entityId: holder.personId,
                    churchId: holder.guardianOf,
                    metadata: { via: "whatsappOptOut", minor: link.whatsAppToMinor, guardian: false },
                },
                tx,
            );
        }
        return view;
    });
}
