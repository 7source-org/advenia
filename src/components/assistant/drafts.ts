import { useCallback, useSyncExternalStore } from "react";

/**
 * What the Person wrote and did not send, by the conversation or task it is for. Drafts can hold personal data, so they
 * live in memory only, with the chat of one Link: a reload, another Church or signing out ends them. Only the field that
 * shows a draft renders as it is typed.
 */
export type Drafts<T> = {
    get: (id: string) => T;
    set: (id: string, change: (draft: T) => T) => void;
    clear: (id: string) => void;
    subscribe: (listener: () => void) => () => void;
};

export function createDrafts<T>(blank: T): Drafts<T> {
    const drafts = new Map<string, T>();
    const listeners = new Set<() => void>();
    const get = (id: string) => drafts.get(id) ?? blank;
    const changed = () => {
        for (const listener of listeners) listener();
    };
    return {
        get,
        set: (id, change) => {
            drafts.set(id, change(get(id)));
            changed();
        },
        clear: (id) => {
            if (drafts.delete(id)) changed();
        },
        subscribe: (listener) => {
            listeners.add(listener);
            return () => void listeners.delete(listener);
        },
    };
}

export function useDraft<T>(drafts: Drafts<T>, id: string) {
    const read = useCallback(() => drafts.get(id), [drafts, id]);
    return useSyncExternalStore(drafts.subscribe, read, read);
}

export type MessageDraft = {
    text: string;
    /** It holds a transcript that the Person was asked to review */
    reviewing: boolean;
    /** Messages the server did not keep, while the field already held something newer ("" when there is none) */
    unsent: string;
};
export const blankMessage: MessageDraft = { text: "", reviewing: false, unsent: "" };

const joined = (first: string, second: string) => [first, second].filter((part) => part.trim()).join("\n\n");

/** Gives a message that was not kept back to its field, or beside it when the Person already wrote something else. */
export const giveBack = (draft: MessageDraft, content: string): MessageDraft =>
    draft.text.trim() ? { ...draft, unsent: joined(draft.unsent, content) } : { ...draft, text: content };

/** Joins what was not sent with what was written since, in that order. */
export const putBack = (draft: MessageDraft): MessageDraft => ({ ...draft, text: joined(draft.unsent, draft.text), unsent: "" });
