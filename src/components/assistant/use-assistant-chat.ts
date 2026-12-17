"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { chatApi, ChatApiError, type ChatMessage, type Conversation, type PageContext, type StreamEvent } from "./chat-api";

/** What the chat shows about the screen it was opened from: ids for the server, a label for the person. */
export type AttachedContext = PageContext & { subject: "service" | "ministry" | "schedule" };

/** Conversations, messages and the reply in progress for one Link: shared by the popup and the dedicated page. */
export function useAssistantChat(linkId: string, name: string) {
    const api = useMemo(() => chatApi(linkId), [linkId]);
    const errors = useTranslations("Errors");
    const t = useTranslations("AssistantChat");
    const [conversations, setConversations] = useState<Conversation[] | null>(null);
    const [query, setQuery] = useState("");
    const [activeId, setActiveId] = useState<string | null>(null);
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [streaming, setStreaming] = useState<{ replyId: string | null } | null>(null);
    const [context, setContext] = useState<AttachedContext | null>(null);
    const [announcement, setAnnouncement] = useState("");
    const controller = useRef<AbortController | null>(null);

    const fail = useCallback(
        (error: unknown) => {
            if (error instanceof DOMException && error.name === "AbortError") return;
            const key = ("codes." + (error instanceof ChatApiError ? error.code : "")) as Parameters<typeof errors.has>[0];
            toast.error(errors.has(key) ? errors(key) : t("failed", { name }));
        },
        [errors, t, name],
    );

    const select = useCallback(
        async (id: string | null) => {
            setActiveId(id);
            setMessages([]);
            if (id) await api.messages(id).then(setMessages).catch(fail);
        },
        [api, fail],
    );
    // The most recent conversation opens the first time the list arrives.
    const opened = useRef(false);
    const refresh = useCallback(
        (q = query) =>
            api
                .list(q)
                .then((list) => {
                    setConversations(list);
                    if (opened.current) return;
                    opened.current = true;
                    if (list[0]) void select(list[0].id);
                })
                .catch((error: unknown) => {
                    setConversations([]);
                    fail(error);
                }),
        [api, fail, query, select],
    );
    useEffect(() => {
        const timer = setTimeout(() => void refresh(query), query ? 250 : 0);
        return () => clearTimeout(timer);
    }, [query, refresh]);

    async function create() {
        const conversation = await api.create().catch(fail);
        if (!conversation) return null;
        setConversations((list) => [conversation, ...(list ?? [])]);
        await select(conversation.id);
        return conversation.id;
    }

    async function follow(id: string, events: AsyncGenerator<StreamEvent>, placeholder?: ChatMessage) {
        let reply: ChatMessage | null = null;
        try {
            for await (const event of events) {
                if (event.type === "start") {
                    reply = event.reply;
                    const created = [event.request, event.reply].filter((m): m is ChatMessage => !!m);
                    setStreaming({ replyId: event.reply.id });
                    setMessages((list) => [...list.filter((m) => m !== placeholder), ...created]);
                } else if (event.type === "delta") {
                    const replyId = reply?.id;
                    setMessages((list) => list.map((m) => (m.id === replyId ? { ...m, content: m.content + event.text } : m)));
                } else if (event.type === "end") {
                    setMessages((list) => list.map((m) => (m.id === event.reply.id ? event.reply : m)));
                    if (event.reply.status === "complete") setAnnouncement(event.reply.content);
                } else throw new ChatApiError(500, event.error.code);
            }
        } catch (error) {
            fail(error);
            // What the server kept (an interrupted reply to retry, or nothing for a refused request) is the truth.
            await api
                .messages(id)
                .then(setMessages)
                .catch(() => undefined);
        } finally {
            setStreaming(null);
            controller.current = null;
            void refresh();
        }
    }

    async function send(content: string) {
        const id = activeId ?? (await create());
        if (!id) return;
        const abort = new AbortController();
        controller.current = abort;
        const now = new Date().toISOString();
        const placeholder: ChatMessage = {
            id: "pending",
            role: "user",
            content,
            status: "complete",
            rating: null,
            createdAt: now,
            updatedAt: now,
        };
        setMessages((list) => [...list, placeholder]);
        setStreaming({ replyId: null });
        const page = context ? { serviceId: context.serviceId, ministryId: context.ministryId } : undefined;
        await follow(id, api.send(id, content, page, abort.signal), placeholder);
    }

    async function retry(messageId: string) {
        if (!activeId) return;
        const abort = new AbortController();
        controller.current = abort;
        setStreaming({ replyId: null });
        await follow(activeId, api.retry(activeId, messageId, abort.signal));
    }

    async function stop() {
        const replyId = streaming?.replyId;
        if (activeId && replyId) await api.stop(activeId, replyId).catch(() => undefined);
        controller.current?.abort();
    }

    async function rate(message: ChatMessage, rating: 1 | -1) {
        if (!activeId) return;
        const updated = await api.rate(activeId, message, message.rating === rating ? null : rating).catch(fail);
        if (updated) setMessages((list) => list.map((m) => (m.id === updated.id ? updated : m)));
    }

    async function update(conversation: Conversation, change: { title?: string; pinned?: boolean }) {
        const updated = await api.update(conversation, change).catch(fail);
        if (updated) await refresh();
    }

    async function remove(id: string) {
        try {
            await api.remove(id);
            toast.success(t("deleted"));
            if (id === activeId) await select(null);
            await refresh();
        } catch (error) {
            fail(error);
        }
    }

    const active = conversations?.find((c) => c.id === activeId) ?? null;
    return {
        linkId,
        conversations,
        query,
        setQuery,
        active,
        messages,
        streaming,
        context,
        setContext,
        announcement,
        select,
        create,
        send,
        retry,
        stop,
        rate,
        update,
        remove,
    };
}
export type AssistantChat = ReturnType<typeof useAssistantChat>;
