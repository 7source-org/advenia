import type { AssistantCaps } from "@/features/assistant/schemas";

/** The Link the chat is on, as the server described it to the page. */
export type ChatLink = {
    linkId: string;
    name: string;
    /** The Church's human support contact ("" when it set none), reachable during a pause too */
    support: string;
    /** Voice notes can be transcribed now */
    voice: boolean;
    caps: AssistantCaps;
    /** Until when the assistant is paused for the Person after repeated unrelated requests */
    blockedUntil: string | null;
};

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
