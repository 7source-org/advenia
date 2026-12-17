"use client";
import { useRef } from "react";
import { AssistantWorkspace } from "@/components/assistant/assistant-workspace";
import { useAssistantChat } from "@/components/assistant/use-assistant-chat";

export function ChatPage({ linkId, name, churchName }: { linkId: string; name: string; churchName: string }) {
    const chat = useAssistantChat(linkId, name);
    const composer = useRef<HTMLTextAreaElement | null>(null);
    return (
        <div className="flex h-[calc(100dvh-8rem)] min-h-[28rem] flex-col overflow-hidden rounded-2xl border bg-background">
            <AssistantWorkspace chat={chat} name={name} churchName={churchName} composerRef={composer} heading="h1" />
        </div>
    );
}
