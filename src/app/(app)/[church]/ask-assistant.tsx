import { AssistantShortcut } from "@/components/assistant/assistant-shortcut";
import type { AttachedContext } from "@/components/assistant/use-assistant-chat";
import { getAssistantAccess } from "@/features/assistant/service";
import type { ChurchContext } from "@/features/churches/service";

/** "Ask <name>" about this screen, shown only when the person may chat with the Church's assistant on their own Link. */
export async function AskAssistant({ context, about }: { context: ChurchContext; about: AttachedContext }) {
    if (!context.link || context.actor.via !== "session") return null;
    const access = await getAssistantAccess(context.actor, context.link.id);
    if (!access.eligible || access.guardian) return null;
    return <AssistantShortcut name={access.name} context={about} />;
}
