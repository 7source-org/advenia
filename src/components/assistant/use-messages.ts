import { useMemo, useState } from "react";
import { useExtendedRead } from "@/hooks/use-private-pages";
import { type ChatMessage, chatPaths } from "./chat-api";

type Rows = ChatMessage[] | undefined;
type Shown = { latest: Rows; earlier: Rows; list: ChatMessage[] };

/**
 * Joins the latest messages with the earlier pages, oldest first. The two are read apart, and a new message moves every
 * page: what leaves the latest ones stays from the last look until the earlier ones bring it.
 */
function join(latest: Rows, earlier: Rows, before: ChatMessage[]) {
    if (!latest || !earlier) return latest?.toReversed() ?? [];
    const [from, to] = [earlier[0]?.createdAt, latest.at(-1)?.createdAt];
    const between = from && to ? before.filter(({ createdAt }) => createdAt >= from && createdAt <= to).toReversed() : [];
    const rows = new Map<string, ChatMessage>();
    for (const row of [...latest, ...between, ...earlier]) if (!rows.has(row.id)) rows.set(row.id, row);
    return [...rows.values()].reverse();
}

/** The messages of a conversation, oldest first, from the latest ones back. While a reply arrives they are written here. */
export function useMessages(linkId: string, conversationId: string | null, arriving: boolean) {
    const read = useExtendedRead<ChatMessage>({ linkId }, (page) => chatPaths(linkId).messages(conversationId ?? "", page), {
        enabled: !!conversationId,
        written: arriving,
    });
    const { first: latest, rest: earlier } = read;
    const joined = useMemo(() => join(latest, undefined, []), [latest]);
    // Joined while rendering, not in an effect: what a read changed shows in the same frame.
    const [shown, setShown] = useState<Shown>({ latest: undefined, earlier: undefined, list: [] });
    let { list } = shown;
    if (shown.latest !== latest || shown.earlier !== earlier) {
        list = earlier ? join(latest, earlier, shown.list) : joined;
        setShown({ latest, earlier, list });
    }
    return { ...read, messages: list };
}
