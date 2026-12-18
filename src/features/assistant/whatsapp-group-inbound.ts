import type { Prisma } from "@prisma/client";
import { digest } from "@/features/notifications/whatsapp-attempt";
import { db } from "@/lib/db";
import { enqueue, transactionJobOptions } from "@/lib/jobs";
import { evolutionGroupParticipants, evolutionOwner } from "@/lib/integrations/evolution/client";
import { normalizePhone } from "@/lib/phone";
import { groupConnection } from "./groups";
import { identify, inboundMaxAge } from "./whatsapp-inbound";

// A message in a WhatsApp group reaches the assistant only from a registered, enabled group of the Church's own
// connection, and only when it mentions the assistant or replies to one of its messages. Everything else (chatter,
// another group, a group with the same name) is dropped here: never stored, never counted, never read by a model.

export type GroupMessage = {
    connection: string;
    churchId: string;
    /** The group as the provider names it */
    group: string;
    /** Who sent it, as the provider names them: a phone JID or a LID, and the phone JID WhatsApp gave beside a LID */
    sender: string | null | undefined;
    senderAlt: string | null | undefined;
    /** Whom it mentions, and who wrote the message it replies to */
    mentioned: string[];
    quoted: string | null | undefined;
    at: number;
    text: string | undefined;
};

/** The E.164 phone a WhatsApp JID (or its bare digits) names, or none: a LID alone never names one. */
export const phoneOfJid = (jid: string | null | undefined) => {
    const digits = jid?.match(/^(\d{7,15})(@s\.whatsapp\.net)?$/)?.[1];
    return digits ? normalizePhone("+" + digits) : null;
};
/** Mentions are written as `@<number>` in the text: the request is what follows. */
const withoutMentions = (text: string) =>
    text
        .replace(/(^|\s)@\d{5,20}\b/g, " ")
        .replace(/\s+/g, " ")
        .trim();

/** Whether the message addresses the connected number: by its phone JID or, in a LID group, by its LID there. */
async function invokes(connection: NonNullable<Awaited<ReturnType<typeof groupConnection>>>, message: GroupMessage) {
    const named = [...message.mentioned, ...(message.quoted ? [message.quoted] : [])];
    if (!named.length) return false;
    try {
        const owner = await evolutionOwner(connection, connection.name);
        if (!owner) return false;
        if (named.includes(owner)) return true;
        if (!named.some((jid) => jid.endsWith("@lid"))) return false;
        const participants = await evolutionGroupParticipants(connection, connection.name, message.group);
        const self = participants.find((p) => p.phoneNumber === owner || p.phoneNumber === owner.split("@")[0]);
        return !!self && named.includes(self.id);
    } catch {
        // Unknown means not addressed: the group hears nothing.
        return false;
    }
}

export async function queueGroupMessage(id: string, message: GroupMessage) {
    const { churchId, group: providerId, at } = message;
    const text = withoutMentions(message.text ?? "");
    if (at < Date.now() - inboundMaxAge || !text) return;
    const group = await db.assistantGroup.findFirst({
        where: { churchId, provider: "evolution", providerId, enabled: true },
        select: { id: true },
    });
    if (!group) return;
    // A LID alone never establishes a phone number.
    const phone = phoneOfJid(message.sender) ?? phoneOfJid(message.senderAlt);
    if (!phone) return;
    const connection = await groupConnection(churchId);
    if (!connection || !(await invokes(connection, message))) return;
    const person = await identify(phone);
    if (!person?.userId) return;
    const key = digest(message.connection, providerId, id);
    const payload = { connection: message.connection, churchId, groupId: group.id, phone, at, text: text.slice(0, 20001) };
    await db.$transaction(async (tx) => {
        const [event] = await tx.assistantInbound.createManyAndReturn({
            data: [{ key, personId: person.id, payload: payload as Prisma.InputJsonValue }],
            skipDuplicates: true,
            select: { id: true },
        });
        if (event) await enqueue("assistant.group", event, transactionJobOptions(tx));
    });
}
