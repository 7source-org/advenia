"use client";
import { useEffect, useLayoutEffect } from "react";
import type { AssistantRequest } from "./assistant-shortcut";
import type { ChatStore } from "./chat-store";
import type { ChatLink } from "./chat-link";
import { useAssistantChat } from "./use-assistant-chat";

export type ChatSessionProps = {
    link: ChatLink;
    /** Where the popup and the dedicated page read the chat */
    store: ChatStore;
    /** What the last contextual shortcut was about */
    request: AssistantRequest | null;
    /** On screen, in the popup or on the dedicated page */
    open: boolean;
};

/** Holds the chat of a Link beside the page, so that starting it never mounts the page again. */
export function ChatSession({ link, store, request, open }: ChatSessionProps) {
    const chat = useAssistantChat(link, open);
    // Before the paint, so what is typed or streamed shows in the same frame
    useLayoutEffect(() => store.set(chat));
    useLayoutEffect(() => () => store.set(null), [store]);
    const { setContext } = chat.reply.actions;
    useEffect(() => {
        if (request) setContext(request.context);
    }, [request, setContext]);
    return null;
}
