import { useSyncExternalStore } from "react";
import type { AssistantChat } from "./use-assistant-chat";

/** The chat in progress of a Link, or null before it starts. Only who shows it renders when it changes, not the page. */
export type ChatStore = {
    get: () => AssistantChat | null;
    set: (chat: AssistantChat | null) => void;
    subscribe: (listener: () => void) => () => void;
};

export function createChatStore(): ChatStore {
    let chat: AssistantChat | null = null;
    const listeners = new Set<() => void>();
    return {
        get: () => chat,
        set: (next) => {
            chat = next;
            for (const listener of listeners) listener();
        },
        subscribe: (listener) => {
            listeners.add(listener);
            return () => void listeners.delete(listener);
        },
    };
}

const noChat = () => null;
/** Null before the chat starts, and on the server. */
export const useStoredChat = (store: ChatStore) => useSyncExternalStore(store.subscribe, store.get, noChat);
