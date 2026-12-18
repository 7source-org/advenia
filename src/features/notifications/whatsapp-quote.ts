import { db } from "@/lib/db";

const select = {
    delivery: {
        select: {
            channel: true,
            recipient: true,
            address: true,
            notification: { select: { id: true, churchId: true, personId: true } },
        },
    },
} as const;

/**
 * The Notification a WhatsApp reply quotes: only the original delivery of that exact message, sent through the same
 * connection (the key binds the provider scope) to this sender as the Person themselves. A Guardian's copy, another
 * recipient's message or an unknown id gives nothing. Returns only where it belongs, never what it said: the caller
 * checks the sender's access before reading it.
 */
export async function quotedNotification(
    quote: { provider: "meta" | "evolution"; key: string },
    sender: { personId: string; phone: string },
) {
    const attempt =
        quote.provider === "meta"
            ? await db.metaDeliveryAttempt.findUnique({ where: { messageKey: quote.key }, select })
            : await db.evolutionDeliveryAttempt.findUnique({ where: { messageKey: quote.key }, select });
    const delivery = attempt?.delivery;
    if (
        !delivery ||
        delivery.channel !== "whatsapp" ||
        delivery.recipient !== "person" ||
        delivery.address !== sender.phone ||
        delivery.notification.personId !== sender.personId
    )
        return null;
    return { id: delivery.notification.id, churchId: delivery.notification.churchId };
}
