"use client";
import { z } from "zod";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
    chatApi,
    ChatApiError,
    type ChatMessage,
    type Confirmation,
    type Conversation,
    type PageContext,
    type StreamEvent,
} from "./chat-api";
import { blankMessage, createDrafts, giveBack } from "./drafts";
import { activeTask, type Task, type TaskControl, type AssistantCaps } from "@/features/assistant/schemas";

/** What the chat shows about the screen it was opened from: ids for the server, a label for the person. */
export type AttachedContext = PageContext & { subject: "service" | "ministry" | "schedule" };

/** The Link the chat is on, as the server described it to the page. */
export type ChatLink = {
    linkId: string;
    name: string;
    /** The Church's human support contact ("" when it set none), reachable during a pause too */
    support: string;
    /** Voice notes can be transcribed now */
    voice: boolean;
    caps: AssistantCaps;
    /** Until when the assistant is paused for the Person after repeated unrelated requests */
    blockedUntil: string | null;
};

/** Hears a reply end: `settled` when it was answered or the Person stopped it, false when it was interrupted or failed. */
type ReplyEnd = (settled: boolean) => void;

/** Where the draft and the reply of a first message are kept until its conversation is created. */
const unsaved = "";
const none: ChatMessage[] = [];

/** How often confirmations are checked again while the chat is open: a change elsewhere can invalidate one. */
const confirmationsEvery = 15_000;
/** Whether a confirmation still asks something of the Person: approval, or a look at what changed. */
export const isOpen = (c: Confirmation, now = Date.now()) =>
    c.status === "pending" || (c.status === "invalidated" && Date.parse(c.expiresAt) > now);

/**
 * Conversations, messages and the reply in progress for one Link: shared by the popup and the dedicated page. While it is
 * not `open` a reply carries on, but nothing is polled: the launcher counts what awaits (`useAttentionCount`).
 */
export function useAssistantChat(link: ChatLink, open = true) {
    const { linkId, name, support, voice, caps } = link;
    const api = useMemo(() => chatApi(linkId), [linkId]);
    const errors = useTranslations("Errors");
    const t = useTranslations("AssistantChat");
    const [conversations, setConversations] = useState<Conversation[] | null>(null);
    const [query, setQuery] = useState("");
    const [activeId, setActiveId] = useState<string | null>(null);
    /** The conversation on screen, for what is answered after the Person chose another one */
    const shown = useRef<string | null>(null);
    /** How many times it was chosen, the same one again included */
    const choices = useRef(0);
    // Messages and the reply in progress belong to a conversation, not to the screen: the Person can change
    // conversation, and write there, while a reply arrives.
    const [logs, setLogs] = useState<Record<string, ChatMessage[]>>({});
    const [replies, setReplies] = useState<Record<string, { replyId: string | null }>>({});
    const edit = useCallback(
        (id: string, change: (list: ChatMessage[]) => ChatMessage[]) => setLogs((all) => ({ ...all, [id]: change(all[id] ?? none) })),
        [],
    );
    const [drafts] = useState(() => createDrafts(blankMessage));
    /** The correction being written for each task */
    const [corrections] = useState(() => createDrafts(""));
    /** Takes what was written before there was a conversation to the one it was for. */
    const adopt = useCallback(
        (id: string) => {
            const draft = drafts.get(unsaved);
            if (draft === blankMessage) return;
            drafts.set(id, () => draft);
            drafts.clear(unsaved);
        },
        [drafts],
    );
    const [context, setContext] = useState<AttachedContext | null>(null);
    const [announcement, setAnnouncement] = useState("");
    const [blockedUntil, setBlockedUntil] = useState(link.blockedUntil);
    // A page refreshed by the server brings the Link's current pause (adjusted while rendering, not in an effect).
    const [served, setServed] = useState(link.blockedUntil);
    if (served !== link.blockedUntil) {
        setServed(link.blockedUntil);
        setBlockedUntil(link.blockedUntil);
    }
    /** Seconds to wait after the Link's limit per minute, while the wait lasts */
    const [wait, setWait] = useState<number | null>(null);
    /** The request of each conversation's reply in progress */
    const controllers = useRef(new Map<string, AbortController>());
    /** How many replies began in each conversation, to tell what was read before one of them */
    const turns = useRef(new Map<string, number>());
    const listeners = useRef(new Set<ReplyEnd>());
    /** Tells when the reply on screen ends, as the next message can go. Returns how to stop listening. */
    const onReplyEnd = useCallback((listener: ReplyEnd) => {
        listeners.current.add(listener);
        return () => void listeners.current.delete(listener);
    }, []);
    const begin = (id: string, abort: AbortController) => {
        controllers.current.set(id, abort);
        turns.current.set(id, (turns.current.get(id) ?? 0) + 1);
        setReplies((all) => ({ ...all, [id]: { replyId: null } }));
    };
    const forget = (id: string) => {
        controllers.current.delete(id);
        setReplies(({ [id]: _, ...rest }) => rest);
    };
    const release = (id: string, settled: boolean) => {
        forget(id);
        if (id === (shown.current ?? unsaved)) for (const listener of [...listeners.current]) listener(settled);
    };
    const [confirmations, setConfirmations] = useState<Confirmation[]>([]);
    /** What is announced at once (`aria-live="assertive"`): a confirmation invalidated */
    const [urgent, setUrgent] = useState("");
    const seen = useRef<Map<string, Confirmation["status"]> | null>(null);
    // The pause ends on its own at its release time, and a wait after its seconds.
    useEffect(() => {
        if (!blockedUntil) return;
        const timer = setTimeout(() => setBlockedUntil(null), Math.max(0, Date.parse(blockedUntil) - Date.now()));
        return () => clearTimeout(timer);
    }, [blockedUntil]);
    useEffect(() => {
        if (wait === null) return;
        const timer = setTimeout(() => setWait(null), wait * 1000);
        return () => clearTimeout(timer);
    }, [wait]);

    const fail = useCallback(
        (error: unknown) => {
            if (error instanceof DOMException && error.name === "AbortError") return;
            // A pause shows as a notice above the composer, with its release time.
            if (error instanceof ChatApiError && error.code === "AI_BLOCKED" && error.details?.until) {
                setBlockedUntil(error.details.until);
                return;
            }
            // So does a wait after too many requests in a minute, for its seconds.
            if (error instanceof ChatApiError && error.code === "AI_RATE_LIMITED" && error.details?.retryAfter) {
                setWait(error.details.retryAfter);
                return;
            }
            const key = ("codes." + (error instanceof ChatApiError ? error.code : "")) as Parameters<typeof errors.has>[0];
            toast.error(errors.has(key) ? errors(key) : t("failed", { name }));
        },
        [errors, t, name],
    );

    const refreshConfirmations = useCallback(
        () =>
            api
                .confirmations()
                .then((list) => {
                    // A confirmation that was pending and is now invalidated is announced at once.
                    const before = seen.current;
                    const changed = before ? list.find((c) => c.status === "invalidated" && before.get(c.id) === "pending") : undefined;
                    if (changed) setUrgent(t("confirmationInvalidated", { title: changed.title }));
                    seen.current = new Map(list.map((c) => [c.id, c.status]));
                    setConfirmations(list);
                })
                .catch(() => undefined),
        [api, t],
    );
    useEffect(() => {
        if (!open) return;
        void refreshConfirmations();
        const timer = setInterval(() => void refreshConfirmations(), confirmationsEvery);
        return () => clearInterval(timer);
    }, [refreshConfirmations, open]);

    const [tasks, setTasks] = useState<Task[]>([]);
    const [notices, setNotices] = useState<Task[]>([]);
    const [pages, setPages] = useState(1);
    const [more, setMore] = useState(false);
    const previous = useRef<Task[] | null>(null);
    const sequence = useRef(0);
    const refreshTasks = useCallback(async () => {
        const request = ++sequence.current;
        // Keep polling the latest page when the Person looks at history. At most 50 tasks can be active.
        const results = await Promise.all(Array.from({ length: pages }, (_, index) => api.tasks(index + 1))).catch(() => null);
        if (!results) return;
        const first = results[0]!;
        const recent = results.flatMap((result) => result.data);
        const open = first.pagination.total > recent.length ? await api.tasks(1, true).catch(() => null) : null;
        const requested = z.uuid().safeParse(new URLSearchParams(window.location.search).get("assistantTask")).data;
        const all = [...(open?.data ?? []), ...recent];
        const target = requested ? (all.find((task) => task.id === requested) ?? (await api.task(requested).catch(() => null))) : null;
        if (request !== sequence.current) return;
        const rows = [...new Map(all.map((row) => [row.id, row])).values()];
        const before = previous.current;
        const updates = before
            ? rows.filter((row) => {
                  const was = before.find((item) => item.id === row.id);
                  return (
                      row.status !== "running" &&
                      row.status !== "cancelled" &&
                      (was
                          ? was.status !== row.status
                          : first.data.includes(row) && (!before.length || row.updatedAt >= before[0]!.updatedAt))
                  );
              })
            : [];
        if (updates.length) {
            setNotices((old) => [...new Map([...old, ...updates].map((row) => [row.id, row])).values()]);
            void refreshConfirmations();
        }
        previous.current = rows;
        setMore(first.pagination.total > recent.length);
        setTasks(target ? [target, ...rows.filter((task) => task.id !== target.id)] : rows);
    }, [api, pages, refreshConfirmations]);
    const interval = tasks.some((task) => task.status === "running" || task.busy) ? 2000 : 15000;
    useEffect(() => {
        if (!open) return;
        void refreshTasks();
        const timer = setInterval(() => void refreshTasks(), interval);
        return () => clearInterval(timer);
    }, [refreshTasks, interval, open]);
    async function control(id: string, input: TaskControl) {
        try {
            await api.control(id, input);
            await refreshTasks();
            setNotices((previous) => previous.filter((task) => task.id !== id));
            return true;
        } catch (error) {
            fail(error);
            await refreshTasks();
            return false;
        }
    }

    const show = useCallback((id: string | null) => {
        shown.current = id;
        choices.current++;
        setActiveId(id);
        // What was announced belongs to the conversation left behind.
        setAnnouncement("");
    }, []);
    /** Reads a conversation's messages. What a reply brought here meanwhile is ahead of what the server had saved. */
    const load = useCallback(
        async (id: string) => {
            const turn = turns.current.get(id);
            const saved = await api.messages(id);
            const ahead = controllers.current.has(id) || turns.current.get(id) !== turn;
            edit(id, (list) => {
                if (!ahead) return saved;
                const here = new Map(list.map((m) => [m.id, m]));
                const rows = saved.map((m) => here.get(m.id) ?? m);
                return [...rows, ...list.filter((m) => !saved.some((row) => row.id === m.id))];
            });
        },
        [api, edit],
    );
    const select = useCallback(
        async (id: string | null) => {
            show(id);
            if (!id) return;
            // Only a reply in progress is worth more than a fresh read, which may bring less than before.
            if (!controllers.current.has(id)) edit(id, () => none);
            await load(id).catch(fail);
        },
        [show, edit, load, fail],
    );
    // The most recent conversation opens the first time the list arrives.
    const opened = useRef(false);
    const refresh = useCallback(
        (q = query) =>
            api
                .list(q)
                .then(async (list) => {
                    setConversations(list);
                    if (opened.current) return;
                    opened.current = true;
                    const requested = z.uuid().safeParse(new URLSearchParams(window.location.search).get("assistantConversation")).data;
                    const first = requested ? (list.find((item) => item.id === requested) ?? (await api.conversation(requested))) : list[0];
                    if (first && !list.includes(first)) setConversations([first, ...list]);
                    // Unless the Person already chose or began another one
                    if (first && !shown.current && !controllers.current.has(unsaved)) {
                        adopt(first.id);
                        void select(first.id);
                    }
                })
                .catch((error: unknown) => {
                    setConversations([]);
                    fail(error);
                }),
        [api, fail, query, select, adopt],
    );
    useEffect(() => {
        const timer = setTimeout(() => void refresh(query), query ? 250 : 0);
        return () => clearTimeout(timer);
    }, [query, refresh]);

    /** Conversations deleted here: what they were being asked has nowhere to go back to. */
    const removed = useRef(new Set<string>());

    /** Creates a conversation and shows it, unless the Person chose another one meanwhile. */
    async function create() {
        const choice = choices.current;
        const conversation = await api.create().catch(fail);
        if (!conversation) return null;
        setConversations((list) => [conversation, ...(list ?? [])]);
        adopt(conversation.id);
        if (choices.current === choice) show(conversation.id);
        return conversation.id;
    }

    /**
     * Writes a reply in its conversation as it streams, on screen or not. It is over at its `end` event, when the next
     * message can go: the server may hold the stream open for a while longer, and its closing no longer changes anything
     * here. False when the server did not keep the request: its `start` event alone does not prove that it did.
     */
    async function follow(id: string, events: AsyncGenerator<StreamEvent>, placeholder?: ChatMessage) {
        let reply: ChatMessage | null = null;
        let request: ChatMessage | undefined;
        const before = new Set((logs[id] ?? none).map((m) => m.id));
        let over = false;
        let settled = false;
        const finish = () => {
            over = true;
            release(id, settled);
            void refresh();
            void refreshConfirmations();
            // A counted request may have started a pause.
            void api
                .access()
                .then((state) => setBlockedUntil(state.blockedUntil))
                .catch(() => undefined);
        };
        try {
            for await (const event of events) {
                if (event.type === "start") {
                    reply = event.reply;
                    request = event.request;
                    const created = [event.request, event.reply].filter((m): m is ChatMessage => !!m);
                    setReplies((all) => ({ ...all, [id]: { replyId: event.reply.id } }));
                    edit(id, (list) => [...list.filter((m) => m !== placeholder && !created.some((c) => c.id === m.id)), ...created]);
                } else if (event.type === "delta") {
                    const replyId = reply?.id;
                    edit(id, (list) => list.map((m) => (m.id === replyId ? { ...m, content: m.content + event.text } : m)));
                } else if (event.type === "block") {
                    const replyId = reply?.id;
                    edit(id, (list) => list.map((m) => (m.id === replyId ? { ...m, blocks: [...m.blocks, event.block] } : m)));
                } else if (event.type === "end") {
                    edit(id, (list) => list.map((m) => (m.id === event.reply.id ? event.reply : m)));
                    if (id === shown.current && event.reply.status === "complete") setAnnouncement(event.reply.content);
                    settled = event.reply.status !== "interrupted";
                    finish();
                } else throw new ChatApiError(500, event.error.code);
            }
        } catch (error) {
            // The reply arrived whole: how its stream closed is of no interest.
            if (over) return true;
            fail(error);
            // A stop aborts the request: the Person ended that reply, nothing failed.
            settled = error instanceof DOMException && error.name === "AbortError";
            // What the server kept (an interrupted reply to retry, or nothing for a refused request) is the truth.
            const saved = await api.messages(id).catch(() => null);
            const asked = request;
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

    /** The transcript of a recorded voice note, or null when it could not be transcribed (the reason is shown). */
    async function transcribe(audio: Blob, seconds: number) {
        return api.transcribe(audio, seconds).catch((error: unknown) => {
            fail(error);
            return null;
        });
    }

    /** Sends a message and follows its reply. A message the server did not keep goes back to its conversation's draft. */
    async function send(content: string, background?: boolean) {
        const abort = new AbortController();
        // From here on, so a message sent while the conversation is created waits instead of creating another.
        begin(activeId ?? unsaved, abort);
        const id = activeId ?? (await create());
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
        void refreshTasks();
    }

    async function retry(messageId: string) {
        if (!activeId) return;
        const abort = new AbortController();
        begin(activeId, abort);
        await follow(activeId, api.retry(activeId, messageId, abort.signal));
    }

    async function stop() {
        const id = activeId ?? unsaved;
        const replyId = replies[id]?.replyId;
        // The reply may end while its stop is answered, and the next one begin: only the stopped one is aborted.
        const current = controllers.current.get(id);
        if (replyId) await api.stop(id, replyId).catch(() => undefined);
        current?.abort();
    }

    async function rate(message: ChatMessage, rating: 1 | -1) {
        if (!activeId) return;
        const updated = await api.rate(activeId, message, message.rating === rating ? null : rating).catch(fail);
        if (updated) edit(activeId, (list) => list.map((m) => (m.id === updated.id ? updated : m)));
    }

    async function update(conversation: Conversation, change: { title?: string; pinned?: boolean }) {
        const updated = await api.update(conversation, change).catch(fail);
        if (updated) await refresh();
    }

    async function remove(id: string, keep?: boolean) {
        try {
            await api.remove(id, keep);
            // Its draft and its reply in progress go with it.
            removed.current.add(id);
            drafts.clear(id);
            controllers.current.get(id)?.abort();
            await refreshTasks();
            toast.success(t("deleted"));
            if (id === shown.current) show(null);
            await refresh();
            return true;
        } catch (error) {
            fail(error);
            return false;
        }
    }

    /** Approves or rejects a confirmation, then shows what happened (the conversation tells it too). */
    async function decide(run: () => Promise<Confirmation>) {
        try {
            const decided = await run();
            if (decided.status === "executed") toast.success(decided.outcome?.text ?? t("approved"));
            else if (decided.status === "failed") {
                const key = ("codes." + (decided.outcome?.code ?? "")) as Parameters<typeof errors.has>[0];
                toast.error(errors.has(key) ? errors(key) : (decided.outcome?.text ?? t("failed", { name })));
            } else if (decided.status === "rejected") toast.success(t("rejected"));
            return decided;
        } catch (error) {
            if (error instanceof ChatApiError && error.code === "AI_CONFIRMATION_INVALIDATED")
                setUrgent(errors("codes.AI_CONFIRMATION_INVALIDATED"));
            else fail(error);
            return null;
        } finally {
            await refreshConfirmations();
            if (activeId) await load(activeId).catch(() => undefined);
        }
    }

    const active = conversations?.find((c) => c.id === activeId) ?? null;
    return {
        linkId,
        voice,
        caps,
        support,
        blockedUntil,
        wait,
        transcribe,
        conversations,
        query,
        setQuery,
        active,
        messages: logs[activeId ?? unsaved] ?? none,
        /** The reply in progress in the conversation on screen */
        streaming: replies[activeId ?? unsaved] ?? null,
        onReplyEnd,
        /** Where the draft of the conversation on screen is in `drafts` */
        draftId: activeId ?? unsaved,
        drafts,
        corrections,
        context,
        setContext,
        announcement,
        urgent,
        confirmations,
        /** Confirmations awaiting the Person: counted in the Tasks tab and on the launcher */
        tasks,
        notices,
        notice: notices[0],
        more,
        loadMore: () => setPages((n) => n + 1),
        control,
        clearNotice: () => setNotices([]),
        attention: tasks.filter((task) => activeTask(task.status)).length + confirmations.filter((c) => isOpen(c)).length,
        approve: (id: string) => decide(() => api.approve(id)),
        approveSecurely: (id: string, secrets: Record<string, string>, acknowledged?: boolean) =>
            decide(() => api.approveSecurely(id, secrets, acknowledged)),
        reject: (id: string) => decide(() => api.reject(id)),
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
