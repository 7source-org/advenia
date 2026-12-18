import type { Actor } from "@/lib/auth";
import { toRole } from "@/lib/auth/permissions";
import { ApiError } from "@/lib/api/errors";
import { privateLinks } from "./access";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { enqueue, transactionJobOptions } from "@/lib/jobs";
import { normalizePhone } from "@/lib/phone";
import { digest } from "@/features/notifications/whatsapp-attempt";

/** A message older than this is history replayed by the provider, never a request. */
export const inboundMaxAge = 30 * 86_400_000;

export type Inbound = {
    route?: string;
    connection: string;
    churchId?: string;
    phone: string;
    /** The key of the message this one quotes, as the provider's delivery records key it: never the provider's id */
    quote?: string;
    at: number;
    text?: string;
    voice?: { id: string; seconds?: number; size?: number };
    /** A registered group the turn came from: its id, and where a reply to the group goes (its provider identifier) */
    groupId?: string;
    to?: string;
};

export async function identify(phone: string) {
    const matches = await db.person.findMany({ where: { phone }, take: 2, select: { id: true, userId: true, language: true } });
    return matches.length === 1 ? matches[0] : null;
}

export async function login(userId: string, input: Inbound) {
    const user = await db.user.findUnique({
        where: { id: userId },
        select: { role: true, banned: true, locale: true },
    });
    if (!user || user.banned) return;
    const actor: Actor = {
        via: "whatsapp",
        whatsapp: { connection: input.connection, phone: input.phone },
        role: toRole(user.role),
        userId,
        scopes: [],
    };
    return { actor, locale: user.locale };
}

async function route(personId: string, userId: string, input: Inbound) {
    const thread = await db.assistantThread.findUnique({
        where: { personId_connection: { personId, connection: input.connection } },
        select: { linkId: true, choices: true },
    });
    if (thread?.linkId) return thread.linkId;
    if (thread?.choices.length) return thread.choices[Number(input.text) - 1];
    const account = await login(userId, input);
    if (!account) return;
    try {
        const links = await privateLinks(account.actor);
        return links.length === 1 ? links[0]?.id : undefined;
    } catch (error) {
        if (!(error instanceof ApiError)) throw error;
    }
}

export async function queuePrivateMessage(id: string, input: Inbound) {
    const phone = normalizePhone("+" + input.phone);
    if (input.at < Date.now() - inboundMaxAge || !phone || (!input.text?.trim() && !input.voice)) return;
    const person = await identify(phone);
    const key = digest(input.connection, id);
    // Never keep an unknown sender's words, or put personal data in the job log.
    const payload = {
        ...input,
        route: person?.userId ? await route(person.id, person.userId, { ...input, phone }) : undefined,
        phone,
        text: person?.userId ? input.text?.slice(0, 20001) : undefined,
        voice: person?.userId ? input.voice : undefined,
        quote: person?.userId ? input.quote : undefined,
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
