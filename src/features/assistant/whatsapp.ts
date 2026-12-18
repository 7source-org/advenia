import { dedicatedChurch, providerOf, readCursor, type Source } from "@/features/assistant/whatsapp-routing";
import { digest } from "@/features/notifications/whatsapp-attempt";
import { checkAudioLimits, transcribeVoice } from "./transcription";
import { metaAudio } from "@/lib/integrations/meta/client";
import { evolutionAudio } from "@/lib/integrations/evolution/client";
import { createTranslator } from "next-intl";
import { messagesFor } from "@/i18n/messages";
import { isLocale, type Locale } from "@/i18n/config";
import { env } from "@/lib/env";
import { db } from "@/lib/db";
import { ApiError } from "@/lib/api/errors";

import { login, identify, takeInbound, type Inbound } from "./whatsapp-inbound";
import { deliver, transport, type Destination } from "./whatsapp-delivery";
import { privateLinks } from "./access";
import { chatSetting } from "./setting";
import { createConversation, fixedTexts, messageSelect, recordFixedTurn, sendMessage, toMessage } from "./conversations";
import { standing } from "./standing";
import { admit } from "./safeguards";
import { replyPage } from "./whatsapp-parts";
import { privateCommands } from "./whatsapp-commands";
import { confirmQuoted, confirmsExplicitly } from "./whatsapp-quotes";
import { quotedNotification } from "@/features/notifications/whatsapp-quote";

export async function translator(locale: Locale) {
    return createTranslator({
        locale,
        messages: await messagesFor(locale),
        namespace: "AssistantWhatsApp",
    });
}

export async function processPrivateMessage({ id }: { id: string }) {
    const event = await takeInbound(id);
    if (!event) return;
    const { input, personId } = event;
    if (!(await transport(input))) return;
    const person = await identify(input.phone);
    const guest = await translator(env.APP_DEFAULT_LOCALE);
    if (!person || person.id !== personId) {
        await deliver(input, [guest("register")]);
        return;
    }
    const account = person.userId && (await login(person.userId, input));
    const language = account ? account.locale : person.language;
    const t = await translator(isLocale(language) ? language : env.APP_DEFAULT_LOCALE);
    if (!account) {
        await deliver(input, [t("proof")]);
        return;
    }
    const { actor } = account;
    const links = await privateLinks(actor);
    // A verified quote names its Notification's Church: the turn goes there, on a Link the Person may chat on now.
    const quoted =
        input.quote &&
        (await quotedNotification({ provider: providerOf(input.connection), key: input.quote }, { personId, phone: input.phone }));
    const quotedLink = quoted ? links.find((l) => l.churchId === quoted.churchId) : undefined;
    const key = { personId, connection: input.connection };
    const inboundAt = new Date(input.at);
    const thread = await db.assistantThread.upsert({
        where: { personId_connection: key },
        create: { ...key, inboundAt, choices: [] },
        update: {},
    });
    if (thread.inboundAt < inboundAt)
        await db.assistantThread.updateMany({ where: { id: thread.id, inboundAt: { lt: inboundAt } }, data: { inboundAt } });
    const text = input.text?.trim() ?? "";
    const switching = /^(church|igreja|iglesia)$/i.test(text);
    const chosen = thread.choices.length && /^\d+$/.test(text) ? thread.choices[Number(text) - 1] : undefined;
    // A queued turn can never follow a new selection or a change in eligibility.
    const selected = quotedLink ? quotedLink.id : switching ? null : (chosen ?? thread.linkId);
    if (
        !quotedLink &&
        !switching &&
        ((selected && selected !== input.route) || (!selected && input.route && (links.length !== 1 || input.route !== links[0]?.id)))
    )
        return;
    const access = selected
        ? links.find((l) => l.id === selected)
        : links.length === 1 && !thread.choices.length && (switching || input.route === links[0]?.id)
          ? links[0]
          : undefined;
    if (!access) {
        const choices = links.map((l) => l.id);
        await db.assistantThread.update({ where: { id: thread.id }, data: { linkId: null, source: null, choices } });
        const prompt = [
            ...(!links.length || selected ? [t("unavailable")] : []),
            ...(links.length ? [t("choose"), ...links.map((l, i) => i + 1 + ". " + l.churchName)] : []),
        ].join("\n");
        await deliver(input, [prompt.slice(0, 3800)], undefined, async () => (await identify(input.phone))?.id === personId);
        return;
    }
    const setting = await chatSetting(actor, access.id);
    const target = { actor, personId, setting, threadId: thread.id };
    const local = await translator(setting.locale);
    const more = /^continue$/i.test(text);
    await db.assistantThread.update({ where: { id: thread.id }, data: { linkId: access.id, choices: [], ...(!more && { source: null }) } });
    if (!quotedLink && (chosen || switching)) {
        await deliver(input, [local("selected", { church: access.churchName })], target);
        return;
    }
    try {
        await admit(access.id, setting.safeguards, "message");
        if (more) {
            if (thread.source && thread.expiresAt && thread.expiresAt > new Date() && thread.linkId === access.id) {
                const source = readCursor(thread.source);
                if (source && (await prepared(input, target, source, thread.offset, thread.expiresAt))) return;
            }
            await deliver(input, [local("expired")], target);
            return;
        }
        await pending(input, target);
        // The Person is told when a quote moved the conversation to another Church: their next turn stays there.
        if (quotedLink && thread.linkId && thread.linkId !== access.id)
            await deliver(input, [local("switched", { church: access.churchName })], target);
        if (quoted && quotedLink && confirmsExplicitly(text)) await answerQuoted(input, target, quoted.id, text);
        else await answerPrivate(input, target);
    } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        const messages = await messagesFor(setting.locale);
        const errors = createTranslator({ locale: setting.locale, messages, namespace: "Errors.codes" });
        const reason =
            error.code === "AI_BLOCKED" && access.blockedUntil
                ? (await fixedTexts(setting)).blocked(access.blockedUntil)
                : errors.has(error.code as Parameters<typeof errors>[0])
                  ? errors(error.code as Parameters<typeof errors>[0])
                  : local("unavailable");
        await deliver(input, [reason], target);
    }
}

async function answerQuoted(input: Inbound, target: Destination, notificationId: string, request: string) {
    const { actor, setting } = target;
    const { url } = await privateCommands(target);
    const reply = await confirmQuoted(target, notificationId, url);
    const id = await recordFixedTurn(actor, setting.access.id, request, reply);
    await prepared(input, target, { kind: "message", id });
}

async function answerPrivate(input: Inbound, target: Destination) {
    const {
        actor,
        setting: { access },
    } = target;
    const content = input.voice ? await voiceText(input, target) : input.text?.trim();
    if (!content) throw ApiError.badRequest("Type your request", "AI_VOICE_UNAVAILABLE");
    if (content.length > target.setting.safeguards.maxCharacters) throw ApiError.badRequest("Message too long", "AI_MESSAGE_TOO_LONG");
    const commands = await privateCommands(target);
    const command = await commands.command(content);
    if (command && typeof command !== "string") {
        await prepared(input, target, command);
        return;
    }
    if (command) {
        await deliver(input, [command], target);
        return;
    }
    const background = /^(background|segundo plano)\s+/i;
    const conversation =
        (await db.assistantConversation.findFirst({
            where: { linkId: access.id, groupId: null },
            orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
            select: { id: true },
        })) ?? (await createConversation(actor, access.id, {}));
    for await (const event of sendMessage(actor, access.id, conversation.id, {
        content: content.replace(background, ""),
        background: background.test(content),
    })) {
        if (event.type === "end") await prepared(input, target, { kind: "message", id: event.reply.id });
    }
}

async function result(target: Destination, source: Source) {
    const {
        actor,
        setting: { access },
    } = target;
    const { kind, id } = source;
    const commands = await privateCommands(target);
    if (kind !== "message")
        return {
            content: await commands.render(source),
            url: kind === "task" ? commands.url + "?assistantTask=" + id : commands.url,
        };
    const row = await db.assistantMessage.findFirst({
        where: { id, role: "assistant", conversation: { linkId: access.id } },
        select: { ...messageSelect, conversationId: true, conversation: { select: { groupId: true } } },
    });
    if (!row) return;
    const message = toMessage(row, await standing(actor, access.id));
    if (message.restricted) return;
    const content = [message.content, ...(await commands.blocks(message.blocks)), message.status === "interrupted" ? commands.url : null]
        .filter(Boolean)
        .join("\n\n");
    // A group's conversation is not one Advenia opens: the chat itself is.
    return { content, url: row.conversation.groupId ? commands.url : commands.url + "?assistantConversation=" + row.conversationId };
}

// A cursor never carries a second copy of a private result. Erasure or a lost standing takes effect immediately.
export async function prepared(input: Inbound, target: Destination, source: Source, offset = 0, expiresAt = new Date(Date.now() + 900000)) {
    const value = await result(target, source);
    if (!value?.content) return false;
    const { content, url } = value;
    const { kind, id, version } = source;
    const hash = digest(content);
    if (version && hash !== version) return false;
    const {
        setting: { locale, access },
        threadId,
    } = target;
    const t = await translator(locale);
    const title = Array.from(content.trim().split("\n", 1)[0] ?? "")
        .slice(0, 48)
        .join("");
    const page = replyPage(content.slice(offset), t("more", { title }) + "\n" + url);
    const sent = await deliver(input, page.parts, target, async () => (await result(target, source))?.content === content);
    if (!offset && (kind === "task" || kind === "message")) {
        if (kind === "task")
            await db.assistantTask.updateMany({
                where: { id, whatsappPending: sent },
                data: { whatsappPending: !sent },
            });
        else
            await db.assistantMessage.updateMany({
                where: { id, whatsappPending: sent },
                data: { whatsappPending: !sent },
            });
    }
    if (sent && (page.rest || offset))
        await db.assistantThread.updateMany({
            where: { id: threadId, linkId: access.id },
            data: {
                source: page.rest ? JSON.stringify({ ...source, version: hash }) : null,
                offset: content.trimEnd().length - page.rest.length,
                expiresAt,
            },
        });
    return true;
}

async function pending(input: Inbound, target: Destination) {
    const linkId = target.setting.access.id;
    const message = await db.assistantMessage.findFirst({
        where: { whatsappPending: true, conversation: { linkId } },
        orderBy: { createdAt: "asc" },
        select: { id: true },
    });
    if (message && (await prepared(input, target, { kind: "message", id: message.id }))) return;
    const task = await db.assistantTask.findFirst({
        where: { whatsappPending: true, linkId },
        orderBy: { createdAt: "asc" },
        select: { id: true },
    });
    if (task) await prepared(input, target, { kind: "task", id: task.id });
}

export async function deliverTask({ id, revision }: { id: string; revision: number }) {
    const task = await db.assistantTask.findFirst({
        where: { id, revision },
        select: {
            linkId: true,
            requesterId: true,
            whatsappConnection: true,
            link: { select: { person: { select: { phone: true, id: true } } } },
        },
    });
    if (!task?.whatsappConnection) return;
    // The worker may receive the same settled revision twice. Claim before contacting the provider.
    const claim = await db.assistantInbound.createMany({ data: [{ key: "result:" + id + ":" + revision }], skipDuplicates: true });
    if (!claim.count) return;
    const {
        whatsappConnection: connection,
        linkId,
        link: {
            person: { phone, id: personId },
        },
    } = task;
    if (!phone) return;
    const thread = await db.assistantThread.findUnique({ where: { personId_connection: { personId, connection } } });
    if (!thread || thread.linkId !== linkId) {
        await db.assistantTask.updateMany({ where: { id, revision }, data: { whatsappPending: true } });
        return;
    }
    const input = {
        phone,
        connection,
        at: +thread.inboundAt,
        churchId: dedicatedChurch(connection),
    };
    const account = await login(task.requesterId, input);
    if (!account) return;
    const setting = await chatSetting(account.actor, linkId);
    await prepared(input, { actor: account.actor, personId, setting, threadId: thread.id }, { kind: "task", id });
}

async function voiceText(input: Inbound, { actor, setting: { access, safeguards } }: Destination) {
    const voice = input.voice!;
    const unsupported = () => ApiError.badRequest("Type your request", "AI_VOICE_UNAVAILABLE");
    if (!access.voice) throw unsupported();
    checkAudioLimits(safeguards, actor.via, voice.seconds, voice.size);
    const sender = await transport(input);
    if (!sender) throw unsupported();
    try {
        const media =
            sender.name !== undefined
                ? { seconds: voice.seconds, size: voice.size, download: () => evolutionAudio(sender, sender.name, voice.id) }
                : await metaAudio(sender, voice.id);
        checkAudioLimits(safeguards, actor.via, media.seconds, media.size);
        const seconds = media.seconds ?? voice.seconds;
        if (!seconds || !media.size) throw unsupported();
        return (await transcribeVoice(actor, access.id, { seconds, length: media.size, download: media.download })).text;
    } catch (error) {
        if (error instanceof ApiError && error.code.startsWith("AI_")) throw error;
        throw unsupported();
    }
}
