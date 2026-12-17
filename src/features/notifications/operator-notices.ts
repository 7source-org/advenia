// Notices to a Church's administrators about running it (its WhatsApp connection, its export), in the app and by e-mail:
// written with the change they report, so each change produces exactly one.
import type { Prisma } from "@prisma/client";
import { effectiveIdentities } from "@/features/persons/service";
import { notDeleted } from "@/lib/db";
import { enqueueMany, transactionJobOptions } from "@/lib/jobs";
import type { NotificationContent, NotificationKind } from "./schemas";
import { notificationLocale, recordInAppDeliveries } from "./send";

type Tx = Prisma.TransactionClient;

/** An active Church (a deactivated one sends nothing) with the people who administer it now: all of them, or those `person` matches. */
async function activeChurchWithAdministrators(tx: Tx, churchId: string, person?: Prisma.PersonWhereInput) {
    const church = await tx.church.findFirst({
        where: { id: churchId, ...notDeleted, active: true },
        select: { id: true, name: true, slug: true, defaultLanguage: true },
    });
    if (!church) return null;
    const links = await tx.link.findMany({
        where: { churchId, active: true, churchAdministrator: true, ...(person && { person }) },
        select: { personId: true },
    });
    return { church, personIds: links.map(({ personId }) => personId) };
}

/**
 * Tells each administrator of the Church, in the app and by e-mail, that its WhatsApp number disconnected after
 * working. Call it in the transaction that opened the incident.
 */
export async function recordWhatsAppDisconnectedNotices(tx: Tx, churchId: string) {
    const told = await activeChurchWithAdministrators(tx, churchId);
    if (told) await recordNotices(tx, told, "whatsappDisconnected", {});
}

/**
 * Tells who requested a Church export that its file is ready, while they still administer the Church (no one else can
 * download it). Call it in the transaction that makes it ready.
 */
export async function recordChurchExportReadyNotice(
    tx: Tx,
    { churchId, userId, exportId, expiresAt }: { churchId: string; userId: string; exportId: string; expiresAt: Date },
) {
    const told = await activeChurchWithAdministrators(tx, churchId, { userId });
    if (told) await recordNotices(tx, told, "churchExportReady", { churchExport: { id: exportId, expiresAt: expiresAt.toISOString() } });
}

/**
 * Tells each administrator of the Church what happened to its monthly assistant budget. Call it in the transaction
 * that recorded the AI call.
 */
export async function recordAssistantBudgetNotice(
    tx: Tx,
    churchId: string,
    assistantBudget: NonNullable<NotificationContent["assistantBudget"]>,
) {
    const told = await activeChurchWithAdministrators(tx, churchId);
    if (told) await recordNotices(tx, told, "assistantBudget", { assistantBudget });
}

async function recordNotices(
    tx: Tx,
    { church, personIds }: NonNullable<Awaited<ReturnType<typeof activeChurchWithAdministrators>>>,
    kind: NotificationKind,
    about: Partial<NotificationContent>,
) {
    const identities = [...(await effectiveIdentities(personIds, tx)).values()];
    if (!identities.length) return;
    const content = { church: { name: church.name, slug: church.slug }, assignments: [], ...about } satisfies NotificationContent;
    const created = await tx.notification.createManyAndReturn({
        data: identities.map((identity) => ({
            churchId: church.id,
            personId: identity.personId,
            userId: identity.userId,
            kind,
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
