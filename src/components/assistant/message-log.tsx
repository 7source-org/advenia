"use client";
import * as React from "react";
import { useTranslations } from "next-intl";
import { usePrivateRead } from "@/hooks/use-private-read";
import { AssistantSymbol } from "./assistant-symbol";
import { chatPaths } from "./chat-api";
import { MessageBubble } from "./message-bubble";
import type { AssistantChat } from "./use-assistant-chat";
import type { MessageList } from "./use-conversations";

/**
 * The messages of the conversation on screen, which it reads by itself: a reply in progress writes there, and only this
 * renders with each piece. Mount it anew for another conversation.
 */
export function MessageLog({
    chat,
    name,
    title,
    composerRef,
}: {
    chat: AssistantChat;
    name: string;
    title: string;
    composerRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
    const t = useTranslations("AssistantChat");
    const { linkId, access, conversations, reply } = chat;
    const { activeId, unavailable } = conversations;
    const { streaming } = reply;
    // What a reply wrote here is ahead of what the server saved, so nothing is read before it ends.
    const { data, denied, error, isLoading } = usePrivateRead<MessageList>({ linkId }, chatPaths(linkId).messages(activeId ?? ""), {
        enabled: !!activeId,
        paused: !!streaming,
    });
    const messages = React.useMemo(() => data?.data.toReversed() ?? [], [data]);
    const failed = !!error && !denied && !data;
    const { fail } = access.actions;
    React.useEffect(() => {
        if (failed) fail(error);
        // Told once, and not at each attempt
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [failed, fail]);
    const end = React.useRef<HTMLDivElement | null>(null);
    const last = messages.at(-1);
    // A block body: browsers now return a promise from scrollIntoView, which React would take for a cleanup.
    React.useEffect(() => {
        end.current?.scrollIntoView?.({ block: "end" });
    }, [messages.length, last?.content]);
    const latestId = last?.id;
    return (
        // The log is not live: replies stream piece by piece, and the finished reply is announced once instead.
        <div
            role="log"
            aria-label={t("log", { title })}
            aria-live="off"
            aria-busy={isLoading}
            className="flex flex-1 flex-col gap-3 overflow-y-auto p-3.5">
            {messages.length === 0 && !streaming && !isLoading && (
                <div className="m-auto flex max-w-xs flex-col items-center gap-2 text-center">
                    <AssistantSymbol className="size-10" />
                    <p className="text-sm text-muted-foreground">{unavailable || denied ? t("conversationGone") : t("empty", { name })}</p>
                </div>
            )}
            {messages.map((message) => (
                <MessageBubble
                    key={message.id}
                    message={message}
                    name={name}
                    retryable={message.id === latestId && !streaming}
                    actions={reply.actions}
                    composerRef={composerRef}
                />
            ))}
            {streaming && !messages.some((m) => m.id === streaming.replyId && m.content) && (
                <p role="status" className="text-xs text-muted-foreground">
                    {t("writing", { name })}
                </p>
            )}
            <div ref={end} />
        </div>
    );
}
