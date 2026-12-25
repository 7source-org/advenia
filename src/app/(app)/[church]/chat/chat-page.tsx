"use client";
import { z } from "zod";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import { useAddressTab } from "@/components/address-tabs";
import { Announcer } from "@/components/assistant/announcer";
import { AssistantWorkspace } from "@/components/assistant/assistant-workspace";
import { ChatSession } from "@/components/assistant/chat-session";
import { ChatSkeleton } from "@/components/assistant/chat-skeleton";
import { useSharedAssistantChat } from "@/components/assistant/shell-assistant";
import type { ChatLink } from "@/components/assistant/chat-link";
import { type AssistantChat, useAssistantChat } from "@/components/assistant/use-assistant-chat";

type Props = ChatLink & { churchName: string };

/** The dedicated page shows the chat the shell holds, so a reply streaming in the popup carries on here. */
export function ChatPage(props: Props) {
    const { held, chat } = useSharedAssistantChat(props.linkId, ChatSession);
    return held ? <Workspace chat={chat} {...props} /> : <OwnChat {...props} />;
}

function OwnChat(props: Props) {
    const chat = useAssistantChat(props);
    return (
        <>
            <Workspace chat={chat} {...props} />
            <Announcer chat={chat} />
        </>
    );
}

function Workspace({ chat, name, churchName }: Props & { chat: AssistantChat | null }) {
    const t = useTranslations("Nav");
    const params = useSearchParams();
    // A link to a task opens where it is
    const tabs = useAddressTab(["chat", "tasks"], z.uuid().safeParse(params.get("assistantTask")).success ? "tasks" : "chat");
    const composer = useRef<HTMLTextAreaElement | null>(null);
    return (
        <div className="flex h-[calc(100dvh-8rem)] min-h-[28rem] flex-col overflow-hidden rounded-2xl border bg-background">
            {/* The workspace starts at an h2, as in the popup, over the h3 of its replies and tasks */}
            <h1 className="sr-only">{t("churchChat")}</h1>
            {chat ? (
                <AssistantWorkspace chat={chat} name={name} churchName={churchName} composerRef={composer} tabs={tabs} />
            ) : (
                <ChatSkeleton name={name} churchName={churchName} />
            )}
        </div>
    );
}
