import type { AssistantChat } from "./use-assistant-chat";

/**
 * The live regions of a chat, one of each. They are on the page before the chat starts and stay with the popup closed: a
 * region that arrives with its text is often not read, and the phone's dialog silences what was not there when it opened.
 */
export function Announcer({ chat }: { chat: AssistantChat | null }) {
    return (
        <>
            <div aria-live="polite" className="sr-only">
                {chat?.announcements.said.map(({ id, text }) => (
                    <p key={id}>{text}</p>
                ))}
            </div>
            {/* An invalidated confirmation is announced at once: approving it would no longer do what it said. */}
            <p aria-live="assertive" className="sr-only">
                {chat?.confirmations.urgent}
            </p>
        </>
    );
}
