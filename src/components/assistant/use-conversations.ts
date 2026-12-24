import { z } from "zod";
import { useEffect, useMemo, useRef, useState } from "react";
import { type FirstPage, useExtendedRead } from "@/hooks/use-private-pages";
import { usePrivateCache, usePrivateRead } from "@/hooks/use-private-read";
import { useStableActions } from "@/hooks/use-stable-actions";
import { type ChatApi, type ChatMessage, chatPaths, type Conversation } from "./chat-api";
import { blankMessage, type Drafts, type MessageDraft } from "./drafts";
import type { ChatAccess } from "./use-access";

/** Where the draft and the reply of a first message are kept until its conversation is created. */
export const unsaved = "";

export type ConversationList = FirstPage<Conversation>;
export type MessageList = FirstPage<ChatMessage>;

type Props = { linkId: string; api: ChatApi; access: ChatAccess; drafts: Drafts<MessageDraft>; open: boolean };

/** The Person's conversations, their search and the one on screen, which the search does not change. */
export function useConversations({ linkId, api, access, drafts, open }: Props) {
    const scope = { linkId };
    const paths = chatPaths(linkId);
    const cache = usePrivateCache(scope);
    const { fail } = access.actions;

    const [query, setQuery] = useState("");
    const [typed, setTyped] = useState("");
    useEffect(() => {
        const timer = setTimeout(() => setTyped(query), 250);
        return () => clearTimeout(timer);
    }, [query]);
    const search = query && typed;
    const all = useExtendedRead<Conversation>(scope, (page) => paths.conversations("", page), { paused: !open });
    const found = useExtendedRead<Conversation>(scope, (page) => paths.conversations(search, page), { enabled: !!search, paused: !open });
    const shown = search ? found : all;
    const { first, rest, denied, error } = shown;
    // One that moved in the list can come in two pages.
    const read = useMemo(
        () => first && (rest ? [...first, ...rest.filter(({ id }) => !first.some((row) => row.id === id))] : first),
        [first, rest],
    );
    // The last list stays while the next search is answered.
    const [listed, setListed] = useState(read);
    if (read && read !== listed) setListed(read);
    const failed = !!error && !read;
    useEffect(() => {
        if (failed) fail(error);
        // Told once, and not at each attempt
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [failed, fail]);

    /** The conversation on screen, and how many times one was chosen, the same one again included */
    const [chosen, setChosen] = useState<{ id: string | null; turn: number }>({ id: null, turn: 0 });
    const [unavailable, setUnavailable] = useState(false);
    /** The same, for what is answered after the Person chose another one */
    const now = useRef(chosen);
    const show = (id: string | null, gone = false) => {
        now.current = { id, turn: now.current.turn + 1 };
        setChosen(now.current);
        setUnavailable(gone);
    };
    /** Takes what was written in one conversation to another that has nothing written. */
    const moveDraft = (from: string, to: string) => {
        const draft = drafts.get(from);
        if (draft === blankMessage) return;
        drafts.set(to, () => draft);
        drafts.clear(from);
    };

    /** The first conversation was opened, or the Person began one before it could be */
    const begun = useRef(false);
    // The one a link asks for opens by itself, or else the most recent, the first time the list arrives.
    useEffect(() => {
        if (begun.current) return;
        const requested = z.uuid().safeParse(new URLSearchParams(window.location.search).get("assistantConversation")).data;
        if (!requested && !all.first) return;
        begun.current = true;
        const first = requested ?? all.first?.[0]?.id;
        if (!first) return;
        moveDraft(unsaved, first);
        show(first);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- only the arrival of the list opens one
    }, [all.first]);

    // One that is not in the list: a link's, one older than the list reaches, or one that was deleted elsewhere.
    const known = (id: string | null) => [...(all.first ?? []), ...(all.rest ?? [])].find((row) => row.id === id);
    const row = known(chosen.id);
    const alone = usePrivateRead<Conversation>(scope, paths.conversation(chosen.id ?? ""), {
        enabled: !!chosen.id && !!all.first && !row,
        paused: !open,
    });
    useEffect(() => {
        const { id } = now.current;
        if (!alone.denied || !id) return;
        // What was written there begins the next one
        moveDraft(id, unsaved);
        show(null, true);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- only the refusal closes it
    }, [alone.denied]);

    const refresh = () => Promise.all([all.refresh(), found.refresh(), alone.refresh()]);
    const actions = useStableActions({
        setQuery: (text: string) => setQuery(text),
        /** The conversation on screen now, whatever was on it when the caller began. */
        current: () => now.current,
        choose: (id: string) => show(id),
        /** The title of any conversation, on screen or not, or empty */
        titleOf: (id: string) => known(id)?.title || (alone.data?.id === id ? alone.data.title : ""),
        refresh,
        /** Creates a conversation and shows it, unless the Person chose another one meanwhile. Fails with its reason told. */
        async create() {
            begun.current = true;
            const { turn } = now.current;
            const conversation = await api.create().catch(fail);
            if (!conversation) return null;
            const listed = !!cache.peek(paths.conversations());
            cache.write<ConversationList>(paths.conversations(), (list) => ({ ...list, data: [conversation, ...(list?.data ?? [])] }));
            // The list was still on its way
            if (!listed) void all.refresh();
            cache.write<MessageList>(paths.messages(conversation.id), () => ({ data: [] }));
            moveDraft(unsaved, conversation.id);
            if (now.current.turn === turn) show(conversation.id);
            return conversation.id;
        },
        /** Renames or pins one, and says whether it did. The list is read after a refusal too: another tab may have changed it. */
        async update(conversation: Conversation, change: { title?: string; pinned?: boolean }) {
            const updated = await api.update(conversation, change).catch(fail);
            await refresh();
            return !!updated;
        },
        /** Takes a deleted conversation out of the list and off the screen. */
        async drop(id: string) {
            if (id === now.current.id) show(null);
            cache.write<ConversationList>(paths.conversations(), (list) => ({
                ...list,
                data: (list?.data ?? []).filter((row) => row.id !== id),
            }));
            await refresh();
        },
    });
    return {
        /** What the search finds, or null before the first answer */
        list: denied ? [] : (listed ?? null),
        /** The list could not be read; it is tried again by itself */
        failed,
        /** What the list has after what is shown, and how its reading goes */
        older: { hasMore: shown.hasMore, adding: shown.adding, failed: shown.failed, more: shown.more },
        query,
        activeId: chosen.id,
        active: row ?? alone.data ?? null,
        /** The conversation asked for was deleted, or is someone else's: no other opens in its place */
        unavailable,
        actions,
    };
}
export type ChatConversations = ReturnType<typeof useConversations>;
