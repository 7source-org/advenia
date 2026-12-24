import { useCallback, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { usePrivateCache } from "@/hooks/use-private-read";
import { useStableActions } from "@/hooks/use-stable-actions";
import type { Block } from "@/features/assistant/schemas";
import { type AttachedContext, type ChatApi, ChatApiError, type ChatMessage, chatPaths, type StreamEvent } from "./chat-api";
import { type Drafts, giveBack, type MessageDraft } from "./drafts";
import type { ChatAccess } from "./use-access";
import type { ChatAnnouncements } from "./use-announcements";
import type { ChatConfirmations } from "./use-confirmations";
import { type ChatConversations, type MessageList, unsaved } from "./use-conversations";
import type { ChatTasks } from "./use-tasks";

/** Hears a reply end: `settled` when it was answered or the Person stopped it, false when it was interrupted or failed. */
type ReplyEnd = (settled: boolean) => void;

type Props = {
    linkId: string;
    api: ChatApi;
    access: ChatAccess;
    conversations: ChatConversations;
    confirmations: ChatConfirmations;
    tasks: ChatTasks;
    announcements: ChatAnnouncements;
    drafts: Drafts<MessageDraft>;
};

/**
 * What is sent and the replies in progress. A reply belongs to its conversation, not to the screen: the Person can change
 * conversation, and write there, while it arrives. Its text is written in the cache, at the address of that
 * conversation's messages, so only the log that shows them renders with it (`message-log.tsx`).
 */
export function useReply({ linkId, api, access, conversations, confirmations, tasks, announcements, drafts }: Props) {
    const t = useTranslations("AssistantChat");
    const format = useFormatter();
    const cache = usePrivateCache({ linkId });
    const paths = chatPaths(linkId);
    const { fail } = access.actions;
    const { current, titleOf } = conversations.actions;
    const { say } = announcements.actions;
    const { activeId } = conversations;
    const [replies, setReplies] = useState<Record<string, { replyId: string | null }>>({});
    /** How many replies ended, in any conversation */
    const [ended, setEnded] = useState(0);
    const [context, setContext] = useState<AttachedContext | null>(null);
    /** How many messages the Person sent */
    const [sent, setSent] = useState(0);
    /** The request of each conversation's reply in progress */
    const controllers = useRef(new Map<string, AbortController>());
    /** Conversations deleted here: what they were being asked has nowhere to go back to */
    const removed = useRef(new Set<string>());
    const listeners = useRef(new Set<ReplyEnd>());
    const onReplyEnd = useCallback((listener: ReplyEnd) => {
        listeners.current.add(listener);
        return () => void listeners.current.delete(listener);
    }, []);

    /** Changes the messages of a conversation, oldest first (the API gives them newest first). */
    const edit = (id: string, change: (list: ChatMessage[]) => ChatMessage[]) => {
        if (removed.current.has(id)) return;
        cache.write<MessageList>(paths.messages(id), (list) => ({ ...list, data: change(list?.data.toReversed() ?? []).toReversed() }));
    };
    const read = (id: string) => cache.read<MessageList>(paths.messages(id)).then(({ data }) => data.toReversed());

    const begin = (id: string, abort: AbortController) => {
        controllers.current.set(id, abort);
        setReplies((all) => ({ ...all, [id]: { replyId: null } }));
        if (id === unsaved || cache.peek(paths.messages(id))) return;
        // The messages were still on their way: what is written here meanwhile is ahead of them.
        void read(id)
            .then((saved) =>
                edit(id, (list) => {
                    const here = new Map(list.map((m) => [m.id, m]));
                    return [...saved.map((m) => here.get(m.id) ?? m), ...list.filter((m) => !saved.some((row) => row.id === m.id))];
                }),
            )
            .catch(() => undefined);
    };
    const forget = (id: string) => {
        controllers.current.delete(id);
        setReplies(({ [id]: _, ...rest }) => rest);
    };
    const release = (id: string, settled: boolean) => {
        forget(id);
        if (id === (current().id ?? unsaved)) for (const listener of [...listeners.current]) listener(settled);
    };

    /** Tells how a reply ended, in one sentence: what it says is in the log, to be read when the Person wants. */
    const tell = (id: string, end: Exclude<ChatMessage["status"], "streaming">, blocks: Block[] = []) => {
        if (removed.current.has(id)) return;
        const { name } = access;
        const parts = [...new Set(blocks.map(({ type }) => type))].map((type) => t(`said.parts.${type}`));
        const text =
            end === "complete"
                ? parts.length
                    ? t("said.completeWith", { name, parts: format.list(parts) })
                    : t("said.complete", { name })
                : t(`said.${end}`);
        say(id === current().id ? text : t("said.elsewhere", { title: titleOf(id) || t("untitled"), text }));
    };

    /**
     * Writes a reply in its conversation as it streams, on screen or not. It is over at its `end` event, when the next
     * message can go: the server may hold the stream open for a while longer, and its closing no longer changes anything
     * here. False when the server did not keep the request: its `start` event alone does not prove that it did.
     */
    async function follow(id: string, events: AsyncGenerator<StreamEvent>, placeholder?: ChatMessage) {
        let reply: ChatMessage | null = null;
        let request: ChatMessage | undefined;
        const before = new Set(cache.peek<MessageList>(paths.messages(id))?.data.map((m) => m.id));
        let over = false;
        let settled = false;
        const change = (to: (reply: ChatMessage) => ChatMessage) => {
            const replyId = reply?.id;
            edit(id, (list) => list.map((m) => (m.id === replyId ? to(m) : m)));
        };
        // The pieces of text that arrive in one frame are written together.
        let text = "";
        let frame: number | null = null;
        const flush = () => {
            if (frame !== null) cancelAnimationFrame(frame);
            frame = null;
            const pieces = text;
            text = "";
            if (pieces) change((m) => ({ ...m, content: m.content + pieces }));
        };
        const finish = () => {
            over = true;
            release(id, settled);
            setEnded((n) => n + 1);
            void conversations.actions.refresh();
            void confirmations.actions.refresh();
            void access.actions.refresh();
        };
        try {
            for await (const event of events) {
                if (event.type === "delta") {
                    text += event.text;
                    frame ??= requestAnimationFrame(flush);
                    continue;
                }
                flush();
                if (event.type === "start") {
                    reply = event.reply;
                    request = event.request;
                    const created = [event.request, event.reply].filter((m): m is ChatMessage => !!m);
                    setReplies((all) => ({ ...all, [id]: { replyId: event.reply.id } }));
                    if (id === current().id) say(t("writing", { name: access.name }));
                    edit(id, (list) => [
                        ...list.filter((m) => m.id !== placeholder?.id && !created.some((c) => c.id === m.id)),
                        ...created,
                    ]);
                } else if (event.type === "block") change((m) => ({ ...m, blocks: [...m.blocks, event.block] }));
                else if (event.type === "end") {
                    change(() => event.reply);
                    const { status, blocks } = event.reply;
                    tell(id, status === "streaming" ? "interrupted" : status, blocks);
                    settled = status !== "interrupted";
                    finish();
                } else throw new ChatApiError(500, event.error.code);
            }
        } catch (error) {
            // The reply arrived whole: how its stream closed is of no interest.
            if (over) return true;
            flush();
            fail(error);
            // A stop aborts the request: the Person ended that reply, nothing failed.
            settled = error instanceof DOMException && error.name === "AbortError";
            // What the server kept (an interrupted reply to retry, or nothing for a refused request) is the truth.
            const saved = await read(id).catch(() => null);
            const asked = request;
            // A refusal was told by its reason
            if (settled) tell(id, "stopped");
            else if (reply && !(error instanceof ChatApiError)) tell(id, "interrupted");
            if (saved) {
                edit(id, () => saved);
                // An answer lost before its `start` event may be to a request that arrived.
                return saved.some((m) =>
                    asked ? m.id === asked.id : m.role === "user" && m.content === placeholder?.content && !before.has(m.id),
                );
            }
            // Not even that can be read: only a reply that began and was not refused proves that the request is there.
            if (asked && !(error instanceof ChatApiError)) return true;
            const gone = [placeholder?.id, asked?.id, asked && reply?.id];
            edit(id, (list) => list.filter((m) => !gone.includes(m.id)));
            return false;
        } finally {
            if (!over) finish();
        }
        return true;
    }

    const actions = useStableActions({
        setContext: (about: AttachedContext | null) => setContext(about),
        /** Sends a message and follows its reply. A message the server did not keep goes back to its conversation's draft. */
        async send(content: string, background?: boolean) {
            const abort = new AbortController();
            setSent((n) => n + 1);
            // From here on, so a message sent while the conversation is created waits instead of creating another.
            begin(activeId ?? unsaved, abort);
            const id = activeId ?? (await conversations.actions.create());
            if (!id) {
                release(unsaved, false);
                drafts.set(unsaved, (draft) => giveBack(draft, content));
                return;
            }
            if (!activeId) {
                forget(unsaved);
                begin(id, abort);
            }
            const now = new Date().toISOString();
            const placeholder: ChatMessage = {
                id: "pending",
                role: "user",
                content,
                blocks: [],
                status: "complete",
                rating: null,
                restricted: false,
                createdAt: now,
                updatedAt: now,
            };
            edit(id, (list) => [...list, placeholder]);
            const page = context ? { serviceId: context.serviceId, ministryId: context.ministryId } : undefined;
            const kept = await follow(id, api.send(id, content, page, abort.signal, background), placeholder);
            if (!kept && !removed.current.has(id)) drafts.set(id, (draft) => giveBack(draft, content));
            void tasks.actions.refresh();
        },
        async retry(messageId: string) {
            if (!activeId) return;
            const abort = new AbortController();
            begin(activeId, abort);
            await follow(activeId, api.retry(activeId, messageId, abort.signal));
        },
        async stop() {
            const id = activeId ?? unsaved;
            const replyId = replies[id]?.replyId;
            // The reply may end while its stop is answered, and the next one begin: only the stopped one is aborted.
            const request = controllers.current.get(id);
            if (replyId) await api.stop(id, replyId).catch(() => undefined);
            request?.abort();
        },
        async rate(message: ChatMessage, rating: 1 | -1) {
            if (!activeId) return;
            const updated = await api.rate(activeId, message, message.rating === rating ? null : rating).catch(fail);
            if (updated) edit(activeId, (list) => list.map((m) => (m.id === updated.id ? updated : m)));
        },
        /** Ends what a deleted conversation still had here: its messages, its draft and its reply in progress. */
        drop(id: string) {
            edit(id, () => []);
            removed.current.add(id);
            drafts.clear(id);
            controllers.current.get(id)?.abort();
        },
    });
    return {
        /** The reply in progress in the conversation on screen */
        streaming: replies[activeId ?? unsaved] ?? null,
        ended,
        /** Tells when the reply on screen ends, as the next message can go. Returns how to stop listening. */
        onReplyEnd,
        sent,
        context,
        /** Where the draft of the conversation on screen is in `drafts` */
        draftId: activeId ?? unsaved,
        drafts,
        actions,
    };
}
export type ChatReply = ReturnType<typeof useReply>;
