import type { ChatLink } from "./use-assistant-chat";
import type { AssistantCaps } from "@/features/assistant/schemas";

/** The Link a chat is on, from the assistant access a server page read (`getAssistantAccess`/`listAssistantAccess`). */
export const toChatLink = (access: {
    id: string;
    name: string;
    support: string;
    voice: boolean;
    caps: AssistantCaps;
    blockedUntil: Date | null;
}): ChatLink => ({
    linkId: access.id,
    name: access.name,
    support: access.support,
    voice: access.voice,
    caps: access.caps,
    blockedUntil: access.blockedUntil?.toISOString() ?? null,
});
