import { db } from "@/lib/db";
import { logger } from "@/lib/logger";

// Fills a conversation with 250 messages of April 3, 2026, one a minute from 08:00 UTC, and its Link with 104 others that
// are older in the list. The API would answer each message with a model.
const [, , id] = process.argv;
if (!id) throw new Error("A test conversation id is required");

async function fill(conversationId: string) {
    const { linkId } = await db.assistantConversation.findUniqueOrThrow({ where: { id: conversationId }, select: { linkId: true } });
    await db.assistantMessage.createMany({
        data: Array.from({ length: 250 }, (_, n) => ({
            conversationId,
            role: n % 2 ? ("assistant" as const) : ("user" as const),
            // Of different heights, as real ones are
            content: `Message ${n + 1}.` + "\nAnother line of it.".repeat(n % 4),
            createdAt: new Date(Date.UTC(2026, 3, 3, 8, n)),
        })),
    });
    const old = new Date("2026-01-01T00:00:00Z");
    await db.assistantConversation.createMany({
        data: Array.from({ length: 104 }, (_, n) => ({
            linkId,
            title: `Older ${n + 1}`,
            createdAt: old,
            updatedAt: new Date(old.getTime() - n * 60_000),
        })),
    });
}

fill(id)
    .finally(() => db.$disconnect())
    .catch((error: unknown) => {
        logger.error({ err: error }, "long test conversation failed");
        process.exitCode = 1;
    });
