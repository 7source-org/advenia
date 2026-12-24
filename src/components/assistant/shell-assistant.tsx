"use client";
import { createContext, type ComponentType, type ReactNode, use, useCallback, useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { churchSlugOfPath } from "@/features/churches/slug";
import type { ShellChurch } from "@/components/layout/app-shell";
import { Announcer } from "./announcer";
import { AssistantLauncher } from "./assistant-launcher";
import type { AssistantRequest } from "./assistant-shortcut";
import type { ChatSessionProps } from "./chat-session";
import { createChatStore, type ChatStore, useStoredChat } from "./chat-store";
import type { AssistantChat } from "./use-assistant-chat";

/** `ChatSession`, received from who has already loaded the chat's code */
type Session = ComponentType<ChatSessionProps>;
type SharedChat = { linkId: string; store: ChatStore; start: (session: Session) => void };

const SharedChatContext = createContext<SharedChat | null>(null);
const emptyStore = createChatStore();

/**
 * The chat the shell holds for a Link, so the popup and the dedicated page show the same reply as it streams. The page
 * brings `ChatSession` and starts the chat when nobody did yet. `held` is false where the shell has no chat for the Link.
 */
export function useSharedAssistantChat(linkId: string, session: Session): { held: boolean; chat: AssistantChat | null } {
    const context = use(SharedChatContext);
    const shared = context?.linkId === linkId ? context : null;
    const chat = useStoredChat(shared?.store ?? emptyStore);
    const start = shared?.start;
    useEffect(() => start?.(session), [start, session]);
    return { held: !!shared, chat };
}

/** Listens to the chat by itself, so the page around it does not render with it. */
function StoredAnnouncer({ store }: { store: ChatStore }) {
    return <Announcer chat={useStoredChat(store)} />;
}

function ChurchChat({
    church,
    children,
}: {
    church: ShellChurch & { assistant: NonNullable<ShellChurch["assistant"]> };
    children: ReactNode;
}) {
    const { linkId, name } = church.assistant;
    const [open, setOpen] = useState(false);
    const onPage = usePathname() === `/${church.slug}/chat`;
    // Nothing here listens to it: `Session` below would write it again on each change
    const [store] = useState(createChatStore);
    const [Session, setSession] = useState<Session | null>(null);
    const start = useCallback((session: Session) => setSession(() => session), []);
    const [request, setRequest] = useState<AssistantRequest | null>(null);
    const shared = useMemo(() => ({ linkId, store, start }), [linkId, store, start]);
    return (
        <SharedChatContext.Provider value={shared}>
            {children}
            <AssistantLauncher
                store={store}
                linkId={linkId}
                name={name}
                churchName={church.name}
                churchSlug={church.slug}
                open={open}
                onOpenChange={setOpen}
                onStart={start}
                onRequest={setRequest}
            />
            <StoredAnnouncer store={store} />
            {Session && <Session link={church.assistant} store={store} request={request} open={open || onPage} />}
        </SharedChatContext.Provider>
    );
}

/** The page, with the chat and launcher of the Church in the URL when the person may chat with its assistant there. */
export function ShellAssistant({ churches, children }: { churches: ShellChurch[]; children: ReactNode }) {
    const slug = churchSlugOfPath(usePathname());
    const church = slug ? churches.find((c) => c.slug === slug) : undefined;
    if (!church?.assistant) return children;
    // One chat state per Link: switching Churches starts from that Church's conversations.
    return (
        <ChurchChat key={church.assistant.linkId} church={{ ...church, assistant: church.assistant }}>
            {children}
        </ChurchChat>
    );
}
