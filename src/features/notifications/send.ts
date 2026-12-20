// Writing one Notification of a Person in a Church: the in-app copy, a Response link per Assignment it asks an answer
// for, and one delivery per channel and recipient (the Person, and a minor's Guardian), queued in the same transaction.
import type { Prisma } from "@prisma/client";
import type { EffectiveIdentity } from "@/features/persons/schemas";
import { isLocale, type Locale } from "@/i18n/config";
import { env } from "@/lib/env";
import { enqueueMany, transactionJobOptions } from "@/lib/jobs";
import { whatsAppRecipients } from "./whatsapp-recipient";
import type { NotificationContent, NotificationKind } from "./schemas";

type Tx = Prisma.TransactionClient;

/** The Person's language, else the Church's default, else the Instance's. */
export function notificationLocale(personLanguage: string | null, churchLanguage: string): Locale {
    if (personLanguage && isLocale(personLanguage)) return personLanguage;
    return isLocale(churchLanguage) ? churchLanguage : env.APP_DEFAULT_LOCALE;
}

/** Records in the Delivery log the in-app copies of these Notifications: stored with them, so sent at once. */
export async function recordInAppDeliveries(tx: Tx, notifications: readonly { id: string; createdAt: Date }[]) {
    if (!notifications.length) return;
    await tx.notificationDelivery.createMany({
        data: notifications.map(({ id, createdAt }) => ({
            notificationId: id,
            channel: "inApp",
            address: null,
            recipient: "person",
            status: "sent",
            sentAt: createdAt,
        })),
    });
}

/** An Assignment a Notification asks the Person to confirm or decline, tied to the publication it states. */
export type AnswerableAssignment = { id: string; schedule: { publishedAt: Date | null; service: { endsAt: Date | null } } };

/** The notes of the given Ministries, once each, in the order given (blank ones left out). */
export function ministryNotes(ministries: readonly { name: string; note: string | null }[]): { ministry: string; note: string }[] {
    const notes = new Map<string, string>();
    for (const { name, note } of ministries) if (note?.trim() && !notes.has(name)) notes.set(name, note.trim());
    return [...notes].map(([ministry, note]) => ({ ministry, note }));
}

/**
 * Writes a Notification for the Person (in the app when they have a login) and queues its e-mails (to the Person's
 * address, and a copy to the Link's Guardian e-mail for a minor) and WhatsApp messages (`whatsAppRecipients`). Returns
 * its id, and whether a WhatsApp copy decides what the Person was told.
 */
export async function writeNotification(
    tx: Tx,
    {
        churchId,
        identity,
        guardian,
        kind,
        locale,
        content,
        ministryIds,
        answerable = [],
    }: {
        churchId: string;
        identity: EffectiveIdentity;
        guardian: { guardianName: string | null; guardianEmail: string | null } | null;
        kind: NotificationKind;
        locale: Locale;
        content: NotificationContent;
        /** The Ministries of the Assignments it states */
        ministryIds: readonly string[];
        answerable?: readonly AnswerableAssignment[];
    },
): Promise<{ id: string; whatsapp: boolean }> {
    const { personId } = identity;
    const notification = await tx.notification.create({
        data: { churchId, personId, userId: identity.userId, kind, locale, content, ministryIds: [...new Set(ministryIds)] },
        select: { id: true, createdAt: true },
    });
    if (identity.userId) await recordInAppDeliveries(tx, [notification]);
    const destinations = (await whatsAppRecipients(tx, churchId, [identity])).get(personId) ?? [];
    const emailRecipients = [
        ...(identity.email && identity.receiveEmail ? [{ recipient: "person" as const, address: identity.email }] : []),
        ...(guardian?.guardianName && guardian.guardianEmail ? [{ recipient: "guardian" as const, address: guardian.guardianEmail }] : []),
    ];
    const recipients = [
        ...emailRecipients.map((recipient) => ({ ...recipient, channel: "email" as const })),
        ...destinations.map(({ recipient, phone }) => ({ recipient, channel: "whatsapp" as const, address: phone })),
    ];
    // Each Assignment it asks an answer for gets a Response link per recipient, tied to the publication it states
    if (answerable.length && recipients.length) {
        await tx.responseLink.createMany({
            data: [...new Set(recipients.map(({ recipient }) => recipient))].flatMap((recipient) =>
                answerable.map((row) => ({
                    assignmentId: row.id,
                    personId,
                    recipient,
                    notificationId: notification.id,
                    publishedAt: row.schedule.publishedAt!,
                    expiresAt: row.schedule.service.endsAt!,
                })),
            ),
        });
    }
    if (recipients.length) {
        const deliveries = await tx.notificationDelivery.createManyAndReturn({
            data: recipients.map(({ recipient, channel, address }) => ({
                notificationId: notification.id,
                channel,
                address: channel === "email" ? address.toLowerCase() : null,
                recipient,
            })),
            select: { id: true },
        });
        await enqueueMany(
            "notification.deliver",
            deliveries.map(({ id }) => ({ deliveryId: id })),
            transactionJobOptions(tx),
        );
    }
    return { id: notification.id, whatsapp: destinations.length > 0 };
}

export type BatchNotificationEntry = {
    churchId: string;
    identity: EffectiveIdentity;
    guardian: { guardianName: string | null; guardianEmail: string | null } | null;
    kind: NotificationKind;
    locale: Locale;
    content: NotificationContent;
    ministryIds: readonly string[];
};

/**
 * Writes multiple Notifications (with in-app and e-mail deliveries, plus Guardian copies for minors) in a fixed number
 * of batched statements inside `tx` — avoids N+1 round-trips when notifying multiple Ministry leaders or voided parties.
 */
export async function writeNotificationsBatch(tx: Tx, entries: readonly BatchNotificationEntry[]): Promise<string[]> {
    if (!entries.length) return [];
    const created = await tx.notification.createManyAndReturn({
        data: entries.map(({ churchId, identity, kind, locale, content, ministryIds }) => ({
            churchId,
            personId: identity.personId,
            userId: identity.userId,
            kind,
            locale,
            content,
            ministryIds: [...new Set(ministryIds)],
        })),
        select: { id: true, userId: true, createdAt: true },
    });
    await recordInAppDeliveries(
        tx,
        created.filter(({ userId }) => userId !== null),
    );
    const rows: Prisma.NotificationDeliveryCreateManyInput[] = [];
    const churches = new Map<string, EffectiveIdentity[]>();
    for (const { churchId, identity } of entries) {
        const identities = churches.get(churchId) ?? [];
        identities.push(identity);
        churches.set(churchId, identities);
    }
    const phones = new Map(
        await Promise.all(
            // eslint-disable-next-line advenia/no-query-in-loop -- one read per Church of the batch (its provider and Consent rule)
            [...churches].map(async ([churchId, identities]) => [churchId, await whatsAppRecipients(tx, churchId, identities)] as const),
        ),
    );
    for (let i = 0; i < entries.length; i += 1) {
        const { churchId, identity, guardian } = entries[i]!;
        const notificationId = created[i]!.id;
        for (const { recipient } of phones.get(churchId)?.get(identity.personId) ?? []) {
            rows.push({ notificationId, channel: "whatsapp", recipient });
        }
        if (identity.email && identity.receiveEmail) {
            rows.push({ notificationId, channel: "email", address: identity.email.toLowerCase(), recipient: "person" });
        }
        if (guardian?.guardianName && guardian.guardianEmail) {
            rows.push({
                notificationId,
                channel: "email",
                address: guardian.guardianEmail.toLowerCase(),
                recipient: "guardian",
            });
        }
    }
    if (rows.length) {
        const deliveries = await tx.notificationDelivery.createManyAndReturn({
            data: rows,
            select: { id: true },
        });
        await enqueueMany(
            "notification.deliver",
            deliveries.map(({ id }) => ({ deliveryId: id })),
            transactionJobOptions(tx),
        );
    }
    return created.map(({ id }) => id);
}

/**
 * Writes a Guardian-only Notification (`userId: null`, no in-app copy, only a `guardian` e-mail delivery): used when a
 * minor with a Login accepts a Swap or Handover as recipient so their Guardian learns of the new Assignment without
 * duplicating a Notification to the minor. Returns its id, or null when the minor has no Guardian e-mail.
 */
export async function writeGuardianOnlyNotification(
    tx: Tx,
    {
        churchId,
        personId,
        guardian,
        kind,
        locale,
        content,
        ministryIds,
    }: {
        churchId: string;
        personId: string;
        guardian: { guardianName: string | null; guardianEmail: string | null } | null;
        kind: NotificationKind;
        locale: Locale;
        content: NotificationContent;
        ministryIds: readonly string[];
    },
): Promise<string | null> {
    if (!guardian?.guardianName || !guardian.guardianEmail) return null;
    const notification = await tx.notification.create({
        data: { churchId, personId, userId: null, kind, locale, content, ministryIds: [...new Set(ministryIds)] },
        select: { id: true },
    });
    const delivery = await tx.notificationDelivery.create({
        data: {
            notificationId: notification.id,
            channel: "email",
            address: guardian.guardianEmail.toLowerCase(),
            recipient: "guardian",
        },
        select: { id: true },
    });
    await enqueueMany("notification.deliver", [{ deliveryId: delivery.id }], transactionJobOptions(tx));
    return notification.id;
}
