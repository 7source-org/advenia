import { Suspense } from "react";
import { AssistantShortcut } from "@/components/assistant/assistant-shortcut";
import type { AttachedContext } from "@/components/assistant/chat-api";
import { getAssistantAccess } from "@/features/assistant/service";
import type { ChurchContext } from "@/features/churches/service";

type AskAssistantProps = { context: ChurchContext; about: AttachedContext };

/**
 * "Ask <name>" about this screen, shown only when the person may chat with the Church's assistant on their own Link. The
 * screen does not wait for it, and shows nothing in its place: whether it comes is only known at the end.
 */
export function AskAssistant(props: AskAssistantProps) {
    return (
        <Suspense fallback={null}>
            <Shortcut {...props} />
        </Suspense>
    );
}

async function Shortcut({ context, about }: AskAssistantProps) {
    if (!context.link || context.actor.via !== "session") return null;
    const access = await getAssistantAccess(context.actor, context.link.id);
    if (!access.canChat) return null;
    return <AssistantShortcut name={access.name} context={about} />;
}
