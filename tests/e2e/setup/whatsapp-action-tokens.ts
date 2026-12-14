import type { Prisma } from "@prisma/client";
import { whatsAppDetailsToken } from "@/features/notifications/whatsapp-action-token";
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";

// Writes the Notifications given to a Person as their WhatsApp messages stated them and prints, as JSON, the token of each
// message's button: a spec opens the page of every kind without a Meta sender, a Swap or the hour of a reminder.
const [, , json] = process.argv;
if (!json) throw new Error("The test Notifications are required");
const { churchId, personId, notifications } = JSON.parse(json) as {
    churchId: string;
    personId: string;
    notifications: { kind: string; locale: string; recipient?: string; content: Prisma.InputJsonObject }[];
};

Promise.all(
    notifications.map(async ({ kind, locale, recipient = "person", content }) => {
        const { deliveries } = await db.notification.create({
            data: { churchId, personId, kind, locale, content, deliveries: { create: { channel: "whatsapp", recipient, status: "sent" } } },
            select: { deliveries: { select: { id: true } } },
        });
        return whatsAppDetailsToken(deliveries[0]!.id);
    }),
)
    .then((tokens) => process.stdout.write(JSON.stringify(tokens)))
    .finally(() => db.$disconnect())
    .catch((error: unknown) => {
        logger.error({ err: error }, "test WhatsApp messages failed");
        process.exitCode = 1;
    });
