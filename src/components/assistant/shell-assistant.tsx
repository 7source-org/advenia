"use client";
import { createContext, useContext, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { churchSlugOfPath } from "@/features/churches/slug";
import type { ShellChurch } from "@/components/layout/app-shell";
import { AssistantLauncher } from "./assistant-launcher";
import { useAssistantChat, type AssistantChat } from "./use-assistant-chat";

const SharedChat = createContext<AssistantChat | null>(null);

/** The chat the shell holds for a Link, so the popup and the dedicated page show the same reply as it streams. */
export function useSharedAssistantChat(linkId: string) {
    const chat = useContext(SharedChat);
    return chat?.linkId === linkId ? chat : null;
}

function ChurchChat({
    church,
    children,
}: {
    church: ShellChurch & { assistant: NonNullable<ShellChurch["assistant"]> };
    children: ReactNode;
}) {
    const { linkId, name } = church.assistant;
    const chat = useAssistantChat(linkId, name);
    return (
        <SharedChat.Provider value={chat}>
            {children}
            <AssistantLauncher chat={chat} name={name} churchName={church.name} churchSlug={church.slug} />
        </SharedChat.Provider>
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
