import { createTranslator } from "next-intl";
import { churchRolesByPhone } from "@/features/churches/service";
import { messagesFor } from "@/i18n/messages";
import { ApiError } from "@/lib/api/errors";
import { can, type ChurchPermission } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import { evolutionGroupParticipants, evolutionOwner } from "@/lib/integrations/evolution/client";
import { logger } from "@/lib/logger";
import { privateLinks } from "./access";
import { createConversation, fixedTexts, sendMessage } from "./conversations";
import type { GroupTurn } from "./group-scope";
import { groupConnection } from "./groups";
import { considerSummary } from "./memory";
import { admit } from "./safeguards";
import { chatSetting } from "./setting";
import { prepared, translator } from "./whatsapp";
import { deliver, transport, type Destination } from "./whatsapp-delivery";
import { phoneOfJid } from "./whatsapp-group-inbound";
import { identify, login, takeInbound, type Inbound } from "./whatsapp-inbound";
import { readCursor } from "./whatsapp-routing";

// A turn in a registered WhatsApp group (EvolutionAPI). Only a sender who may chat with the assistant privately is
// answered; anyone else is met with silence. The group's conversation holds only the turns posted there, apart from
// the sender's private one. Right before anything is posted, the group's current participants are read again: the
// reply goes to the group only when every one of them is a Person of the Church who may read it, and otherwise to the
// requester privately, with a short notice in the group. Warnings, blocks and errors are always private.

type RegisteredGroup = { id: string; churchId: string; providerId: string; ministryIds: string[]; operations: string[] };

/**
 * Whether everyone in the group now may read what needs these Church permissions: each participant but the connected
 * number must be one Person, with an active Link in the Church whose roles grant every one of them. Anyone unknown,
 * known only by LID, or a failed read makes the audience uncertain, which is a no.
 */
async function audienceMay(group: RegisteredGroup, needs: ChurchPermission[]) {
    const connection = await groupConnection(group.churchId);
    if (!connection) return false;
    try {
        const [owner, participants] = await Promise.all([
            evolutionOwner(connection, connection.name),
            evolutionGroupParticipants(connection, connection.name, group.providerId),
        ]);
        // EvolutionAPI may name the connected number by its full JID or by its digits alone.
        const self = phoneOfJid(owner);
        const phones = participants.map((p) => phoneOfJid(p.id) ?? phoneOfJid(p.phoneNumber)).filter((phone) => phone !== self);
        if (!self || phones.some((phone) => !phone)) return false;
        const roles = await churchRolesByPhone(group.churchId, phones as string[]);
        return phones.every((phone) => {
            const held = roles.get(phone!);
            return !!held && [...needs, "church:view" as const].every((need) => can({ churchRoles: held }, need));
        });
    } catch (error) {
        if (error instanceof ApiError) return false;
        throw error;
    }
}

/** What the replies already posted in the group's conversation needed: a later reply may repeat any of it. */
async function postedNeeds(conversationId: string) {
    const rows = await db.assistantMessage.findMany({
        where: { conversationId, role: "assistant", audience: { isEmpty: false } },
        select: { audience: true },
    });
    return rows.flatMap((row) => row.audience as ChurchPermission[]);
}

async function groupTexts(target: Destination) {
    const { locale } = target.setting;
    return createTranslator({ locale, messages: await messagesFor(locale), namespace: "AssistantWhatsApp" });
}

/** The private chat with the requester: their own thread on the connection. */
async function privately(input: Inbound, target: Destination) {
    const { groupId: _group, to: _to, ...direct } = input;
    const key = { personId: target.personId, connection: input.connection };
    const thread = await db.assistantThread.upsert({
        where: { personId_connection: key },
        create: { ...key, inboundAt: new Date(input.at), choices: [] },
        update: {},
        select: { id: true },
    });
    return { input: direct, target: { ...target, threadId: thread.id } };
}

/** Sends the requester a reply privately, and tells the group so (never why). */
async function handOff(input: Inbound, target: Destination, send: (input: Inbound, target: Destination) => Promise<unknown>) {
    const own = await privately(input, target);
    await send(own.input, own.target);
    await deliver(input, [(await groupTexts(target))("privately")], target);
}

/** Moves a turn out of the group's conversation into the requester's latest private one, with what it started. */
async function keepPrivate(target: Destination, groupConversation: string, requestId: string, replyId: string): Promise<string> {
    const { actor, setting } = target;
    const linkId = setting.access.id;
    const own =
        (await db.assistantConversation.findFirst({
            where: { linkId, groupId: null },
            orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
            select: { id: true },
        })) ?? (await createConversation(actor, linkId, {}));
    const request = await db.assistantMessage.findUniqueOrThrow({ where: { id: requestId }, select: { createdAt: true } });
    const since = { conversationId: groupConversation, createdAt: { gte: request.createdAt } };
    await db.$transaction([
        db.assistantMessage.updateMany({ where: { id: { in: [requestId, replyId] } }, data: { conversationId: own.id } }),
        db.assistantTask.updateMany({ where: { linkId, ...since }, data: { conversationId: own.id } }),
        db.assistantConfirmation.updateMany({ where: { linkId, ...since }, data: { conversationId: own.id } }),
        db.assistantConversation.update({ where: { id: own.id }, data: { updatedAt: new Date() } }),
    ]);
    return own.id;
}

export async function processGroupMessage({ id }: { id: string }) {
    const event = await takeInbound(id);
    if (!event?.input.groupId) return;
    const base = event.input;
    if (!(await transport(base))) return;
    const group = await db.assistantGroup.findFirst({
        where: { id: base.groupId, churchId: base.churchId, provider: "evolution", enabled: true },
        select: { id: true, churchId: true, providerId: true, ministryIds: true, operations: true },
    });
    if (!group) return;
    const input: Inbound = { ...base, to: group.providerId };
    // Only someone who may chat privately with the assistant here, and is not paused, is answered.
    const person = await identify(input.phone);
    if (!person?.userId || person.id !== event.personId) return;
    const account = await login(person.userId, input);
    if (!account) return;
    const { actor } = account;
    let access;
    try {
        access = (await privateLinks(actor)).find((link) => link.churchId === group.churchId);
    } catch (error) {
        if (error instanceof ApiError) return;
        throw error;
    }
    if (!access || access.blockedUntil) return;
    const setting = await chatSetting(actor, access.id);
    const key = { personId: person.id, connection: input.connection + "#" + group.id };
    const thread = await db.assistantThread.upsert({
        where: { personId_connection: key },
        create: { ...key, linkId: access.id, inboundAt: new Date(input.at), choices: [] },
        update: { linkId: access.id },
    });
    const target: Destination = { actor, personId: person.id, setting, threadId: thread.id };
    const text = input.text?.trim() ?? "";
    const more = /^continue$/i.test(text);
    try {
        await admit(access.id, setting.safeguards, "message");
        if (more) return await continueInGroup(input, target, group, thread);
        await db.assistantThread.update({ where: { id: thread.id }, data: { source: null } });
        if (text.length > setting.safeguards.maxCharacters) throw ApiError.badRequest("Message too long", "AI_MESSAGE_TOO_LONG");
        const conversation =
            (await db.assistantConversation.findFirst({ where: { linkId: access.id, groupId: group.id }, select: { id: true } })) ??
            (await db.assistantConversation.create({
                data: { linkId: access.id, groupId: group.id, title: "" },
                select: { id: true },
            }));
        const turn: GroupTurn = {
            groupId: group.id,
            ministryIds: group.ministryIds,
            operations: group.operations,
            needs: new Set(),
            private: false,
        };
        let requestId = "";
        let replyId = "";
        for await (const event of sendMessage(actor, access.id, conversation.id, { content: text }, undefined, turn)) {
            if (event.type === "start") requestId = event.request?.id ?? "";
            if (event.type === "end") replyId = event.reply.id;
        }
        const needs = [...new Set([...turn.needs, ...(await postedNeeds(conversation.id))])];
        // A summary is asked for only once the turn has its place: one queued sooner could fold a private turn into the
        // group's summary.
        let settled = conversation.id;
        if (!turn.private && (await audienceMay(group, needs))) {
            await db.assistantMessage.update({ where: { id: replyId }, data: { audience: needs } });
            await prepared(input, target, { kind: "message", id: replyId });
        } else {
            settled = await keepPrivate(target, conversation.id, requestId, replyId);
            await handOff(input, target, (own, to) => prepared(own, to, { kind: "message", id: replyId }));
        }
        await considerSummary(settled, actor.via).catch((error: unknown) =>
            logger.warn({ err: error, conversationId: settled }, "assistant summary not queued"),
        );
    } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        // Why a request was not answered is the requester's alone.
        const messages = await messagesFor(setting.locale);
        const errors = createTranslator({ locale: setting.locale, messages, namespace: "Errors.codes" });
        const reason =
            error.code === "AI_BLOCKED" && access.blockedUntil
                ? (await fixedTexts(setting)).blocked(access.blockedUntil)
                : errors.has(error.code as Parameters<typeof errors>[0])
                  ? errors(error.code as Parameters<typeof errors>[0])
                  : (await translator(setting.locale))("unavailable");
        const own = await privately(input, target);
        await deliver(own.input, [reason], own.target);
    }
}

/** The rest of the requester's last answer here: in the group while everyone there may still read it, else privately. */
async function continueInGroup(
    input: Inbound,
    target: Destination,
    group: RegisteredGroup,
    thread: { id: string; source: string | null; offset: number; expiresAt: Date | null; linkId: string | null },
) {
    const source = thread.source && thread.expiresAt && thread.expiresAt > new Date() ? readCursor(thread.source) : undefined;
    const message =
        source?.kind === "message" &&
        (await db.assistantMessage.findFirst({
            where: { id: source.id, conversation: { linkId: target.setting.access.id, groupId: group.id } },
            select: { audience: true, conversationId: true },
        }));
    if (!source || !message || !thread.expiresAt) {
        await deliver(input, [(await groupTexts(target))("expired")], target);
        return;
    }
    const needs = [...new Set([...(message.audience as ChurchPermission[]), ...(await postedNeeds(message.conversationId))])];
    const { offset, expiresAt } = thread;
    if (await audienceMay(group, needs)) {
        if (!(await prepared(input, target, source, offset, expiresAt)))
            await deliver(input, [(await groupTexts(target))("expired")], target);
        return;
    }
    await db.assistantThread.update({ where: { id: thread.id }, data: { source: null } });
    await handOff(input, target, (own, to) => prepared(own, to, source, offset, expiresAt));
}
