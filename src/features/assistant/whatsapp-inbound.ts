import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { enqueue, transactionJobOptions } from "@/lib/jobs";
import { normalizePhone } from "@/lib/phone";
import { digest } from "@/features/notifications/whatsapp-attempt";

export type Inbound = {
    connection: string;
    churchId?: string;
    phone: string;
    at: number;
    text?: string;
    voice?: { id: string; seconds?: number; size?: number };
};

export async function identify(phone: string) {
    const matches = await db.person.findMany({ where: { phone }, take: 2, select: { id: true, userId: true, language: true } });
    return matches.length === 1 ? matches[0] : null;
}

export async function queuePrivateMessage(id: string, input: Inbound) {
    const phone = normalizePhone("+" + input.phone);
    if (input.at < Date.now() - 30 * 86400000 || !phone || (!input.text?.trim() && !input.voice)) return;
    const person = await identify(phone);
    const key = digest(input.connection, id);
    // Never keep an unknown sender's words, or put personal data in the job log.
    const payload = {
        ...input,
        phone,
        text: person?.userId ? input.text?.slice(0, 20001) : undefined,
        voice: person?.userId ? input.voice : undefined,
    };
    await db.$transaction(async (tx) => {
        const [event] = await tx.assistantInbound.createManyAndReturn({
            data: [{ key, personId: person?.id, payload: payload as Prisma.InputJsonValue }],
            skipDuplicates: true,
            select: { id: true },
        });
        if (event) await enqueue("assistant.private", event, transactionJobOptions(tx));
    });
}
export async function takeInbound(id: string) {
    return db.$transaction(async (tx) => {
        const row = await tx.assistantInbound.findUnique({ where: { id }, select: { payload: true, personId: true } });
        if (!row?.payload) return;
        const claimed = await tx.assistantInbound.updateMany({
            where: { id, payload: { not: Prisma.DbNull } },
            data: { payload: Prisma.DbNull, personId: null },
        });
        if (claimed.count) return { input: row.payload as Inbound, personId: row.personId };
    });
}
