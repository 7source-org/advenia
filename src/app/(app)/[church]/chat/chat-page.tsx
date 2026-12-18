"use client";
import { z } from "zod";
import { useSearchParams } from "next/navigation";
import { useRef } from "react";
import { AssistantWorkspace } from "@/components/assistant/assistant-workspace";
import { useSharedAssistantChat } from "@/components/assistant/shell-assistant";
import { useAssistantChat, type AssistantChat, type ChatLink } from "@/components/assistant/use-assistant-chat";

type Props = ChatLink & { churchName: string };

/** The dedicated page shows the chat the shell holds, so a reply streaming in the popup carries on here. */
export function ChatPage(props: Props) {
    const shared = useSharedAssistantChat(props.linkId);
    return shared ? <Workspace chat={shared} {...props} /> : <OwnChat {...props} />;
}

function OwnChat(props: Props) {
    return <Workspace chat={useAssistantChat(props)} {...props} />;
}

function Workspace({ chat, name, churchName }: Props & { chat: AssistantChat }) {
    const params = useSearchParams();
    const composer = useRef<HTMLTextAreaElement | null>(null);
    return (
        <div className="flex h-[calc(100dvh-8rem)] min-h-[28rem] flex-col overflow-hidden rounded-2xl border bg-background">
            <AssistantWorkspace
                chat={chat}
                name={name}
                churchName={churchName}
                composerRef={composer}
                heading="h1"
                initialTab={z.uuid().safeParse(params.get("assistantTask")).success ? "tasks" : "chat"}
            />
        </div>
    );
}
