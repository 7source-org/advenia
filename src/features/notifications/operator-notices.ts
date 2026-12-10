// Notices to the operators who can act on a Church's WhatsApp connection: written with the change that opened the
// incident, so an incident produces exactly one.
import type { Prisma } from "@prisma/client";
import { effectiveIdentities } from "@/features/persons/service";
import { db, notDeleted } from "@/lib/db";
import { enqueueMany, transactionJobOptions } from "@/lib/jobs";
import type { NotificationContent } from "./schemas";
import { notificationLocale, recordInAppDeliveries } from "./send";

type Tx = Prisma.TransactionClient;

/**
 * Tells each administrator of the Church, in the app and by e-mail, that its WhatsApp number disconnected after
 * working. Call it in the transaction that opened the incident.
 */
export async function recordWhatsAppDisconnectedNotices(tx: Tx = db, churchId: string) {
    const church = await tx.church.findFirst({
        where: { id: churchId, ...notDeleted, active: true },
        select: { name: true, slug: true, defaultLanguage: true },
    });
    if (!church) return;
    const administrators = await tx.link.findMany({
        where: { churchId, active: true, churchAdministrator: true },
        select: { personId: true },
    });
    const identities = [
        ...(
            await effectiveIdentities(
                administrators.map(({ personId }) => personId),
                tx,
            )
        ).values(),
    ];
    if (!identities.length) return;
    const content = { church: { name: church.name, slug: church.slug }, assignments: [] } satisfies NotificationContent;
    const created = await tx.notification.createManyAndReturn({
        data: identities.map((identity) => ({
            churchId,
            personId: identity.personId,
            userId: identity.userId,
            kind: "whatsappDisconnected",
            locale: notificationLocale(identity.language, church.defaultLanguage),
            content,
        })),
        select: { id: true, personId: true, userId: true, createdAt: true },
    });
    await recordInAppDeliveries(
        tx,
        created.filter(({ userId }) => userId !== null),
    );
    const emailOf = new Map(identities.map(({ personId, email }) => [personId, email]));
    const emails = created.flatMap(({ id, personId }) => {
        const email = personId && emailOf.get(personId);
        return email ? [{ notificationId: id, channel: "email", address: email.toLowerCase(), recipient: "person" }] : [];
    });
    if (!emails.length) return;
    const deliveries = await tx.notificationDelivery.createManyAndReturn({ data: emails, select: { id: true } });
    await enqueueMany(
        "notification.deliver",
        deliveries.map(({ id }) => ({ deliveryId: id })),
        transactionJobOptions(tx),
    );
}
