import { digest } from "@/features/notifications/whatsapp-attempt";
import { transcribeVoice } from "./transcription";
import { metaAudio } from "@/lib/integrations/meta/client";
import { evolutionAudio } from "@/lib/integrations/evolution/client";
import { createTranslator } from "next-intl";
import { messagesFor } from "@/i18n/messages";
import { isLocale, type Locale } from "@/i18n/config";
import { env } from "@/lib/env";
import { db } from "@/lib/db";
import { ApiError } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth";
import { toRole } from "@/lib/auth/permissions";
import { identify, takeInbound, type Inbound } from "./whatsapp-inbound";
import { deliver, transport, type Destination } from "./whatsapp-delivery";
import { privateLinks } from "./access";
import { chatSetting } from "./setting";
import { createConversation, fixedTexts, messageSelect, sendMessage, toMessage } from "./conversations";
import { standing } from "./standing";
import { admit } from "./safeguards";
import { replyPage } from "./whatsapp-parts";
import { privateCommands } from "./whatsapp-commands";
import { getTask } from "./tasks";

async function translator(locale: Locale) {
    return createTranslator({ locale, messages: await messagesFor(locale), namespace: "AssistantWhatsApp" });
}

async function login(userId: string, input: Inbound) {
    const user = await db.user.findUnique({ where: { id: userId }, select: { role: true, banned: true, locale: true } });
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
    const selected = switching ? null : (chosen ?? thread.linkId);
    const access = selected ? links.find((l) => l.id === selected) : links.length === 1 && !thread.choices.length ? links[0] : undefined;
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
    if (chosen || switching) {
        await deliver(input, [local("selected", { church: access.churchName })], target);
        return;
    }
    try {
        await admit(access.id, setting.safeguards, "message");
        if (more) {
            if (thread.source && thread.expiresAt && thread.expiresAt > new Date() && thread.linkId === access.id) {
                if (await prepared(input, target, thread.source, thread.offset, thread.expiresAt)) return;
            }
            await deliver(input, [local("expired")], target);
            return;
        }
        await pending(input, target);
        await answerPrivate(input, target);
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
        await prepared(input, target, "task:" + command.id);
        return;
    }
    if (command) {
        await deliver(input, replyPage(command, commands.url).parts, target);
        return;
    }
    const background = /^(background|segundo plano)\s+/i;
    const conversation =
        (await db.assistantConversation.findFirst({
            where: { linkId: access.id },
            orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
            select: { id: true },
        })) ?? (await createConversation(actor, access.id, {}));
    for await (const event of sendMessage(actor, access.id, conversation.id, {
        content: content.replace(background, ""),
        background: background.test(content),
    })) {
        if (event.type === "end") await prepared(input, target, "message:" + event.reply.id);
    }
}

async function result(target: Destination, source: string) {
    const {
        actor,
        setting: { access },
    } = target;
    const [kind, id] = source.split(":");
    if (!id) return;
    const commands = await privateCommands(target);
    if (kind === "task")
        return { content: await commands.task(await getTask(actor, access.id, id)), url: commands.url + "?assistantTask=" + id };
    const row = await db.assistantMessage.findFirst({
        where: { id, role: "assistant", conversation: { linkId: access.id } },
        select: { ...messageSelect, conversationId: true },
    });
    if (!row) return;
    const message = toMessage(row, await standing(actor, access.id));
    if (message.restricted) return;
    const content = [
        message.content,
        ...(await Promise.all(message.blocks.map(commands.block))),
        message.status === "interrupted" ? commands.url : null,
    ]
        .filter(Boolean)
        .join("\n\n");
    return { content, url: commands.url + "?assistantConversation=" + row.conversationId };
}

// A cursor never carries a second copy of a private result. Erasure or a lost standing takes effect immediately.
async function prepared(input: Inbound, target: Destination, source: string, offset = 0, expiresAt = new Date(Date.now() + 900000)) {
    const value = await result(target, source);
    if (!value?.content) return false;
    const { content, url } = value;
    const [kind, id, version] = source.split(":");
    const hash = digest(content);
    if (version && hash !== version) return false;
    const {
        setting: { locale, access },
        threadId,
    } = target;
    const t = await translator(locale);
    const page = replyPage(content.slice(offset), t("more") + "\n" + url);
    const sent = await deliver(input, page.parts, target, async () => (await result(target, source))?.content === content);
    if (!offset && id) {
        if (kind === "task") await db.assistantTask.updateMany({ where: { id, whatsappPending: sent }, data: { whatsappPending: !sent } });
        else await db.assistantMessage.updateMany({ where: { id, whatsappPending: sent }, data: { whatsappPending: !sent } });
    }
    if (sent)
        await db.assistantThread.updateMany({
            where: { id: threadId, linkId: access.id },
            data: { source: page.rest ? [kind, id, hash].join(":") : null, offset: content.trimEnd().length - page.rest.length, expiresAt },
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
    if (message && (await prepared(input, target, "message:" + message.id))) return;
    const task = await db.assistantTask.findFirst({
        where: { whatsappPending: true, linkId },
        orderBy: { createdAt: "asc" },
        select: { id: true },
    });
    if (task) await prepared(input, target, "task:" + task.id);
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
        churchId: connection.startsWith("evolution:") ? connection.split(":")[1] : undefined,
    };
    const account = await login(task.requesterId, input);
    if (!account) return;
    const setting = await chatSetting(account.actor, linkId);
    await prepared(input, { actor: account.actor, personId, setting, threadId: thread.id }, "task:" + id);
}

async function voiceText(input: Inbound, { actor, setting: { access, safeguards } }: Destination) {
    const voice = input.voice!;
    const unsupported = () => ApiError.badRequest("Type your request", "AI_VOICE_UNAVAILABLE");
    if (!access.voice) throw unsupported();
    const check = (seconds?: number, size?: number) => {
        if (seconds && seconds > Math.min(300, safeguards.maxAudioSeconds))
            throw ApiError.badRequest("Audio too long", "AI_AUDIO_TOO_LONG");
        if (size && size > Math.min(10, safeguards.maxAudioMegabytes) * 1024 * 1024)
            throw ApiError.badRequest("Audio too large", "AI_AUDIO_TOO_LARGE");
    };
    check(voice.seconds, voice.size);
    const sender = await transport(input);
    if (!sender) throw unsupported();
    try {
        const media =
            sender.name !== undefined
                ? { seconds: voice.seconds, size: voice.size, download: () => evolutionAudio(sender, sender.name, voice.id) }
                : await metaAudio(sender, voice.id);
        check(media.seconds, media.size);
        const seconds = media.seconds ?? voice.seconds;
        if (!seconds || !media.size) throw unsupported();
        return (await transcribeVoice(actor, access.id, { seconds, length: media.size, download: media.download })).text;
    } catch (error) {
        if (error instanceof ApiError && error.code.startsWith("AI_")) throw error;
        throw unsupported();
    }
}
