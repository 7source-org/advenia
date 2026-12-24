"use client";
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { activeTask } from "@/features/assistant/schemas";
import { useStableActions } from "@/hooks/use-stable-actions";
import { chatApi } from "./chat-api";
import type { ChatLink } from "./chat-link";
import { blankMessage, createDrafts } from "./drafts";
import { useAccess } from "./use-access";
import { useAnnouncements } from "./use-announcements";
import { isOpen, useConfirmations } from "./use-confirmations";
import { useConversations } from "./use-conversations";
import { useReply } from "./use-reply";
import { useTasks } from "./use-tasks";

/**
 * The chat of one Link, shared by the popup and the dedicated page: one part for each owner of data, whose `actions` never
 * change. The messages are not here: the log reads them, so a piece of a reply renders nothing else. While the chat is not
 * `open` a reply carries on, but nothing is polled: the launcher counts what awaits (`useAttentionCount`).
 */
export function useAssistantChat(link: ChatLink, open = true) {
    const { linkId } = link;
    const t = useTranslations("AssistantChat");
    const api = useMemo(() => chatApi(linkId), [linkId]);
    const [drafts] = useState(() => createDrafts(blankMessage));
    const announcements = useAnnouncements();
    const access = useAccess(link, api);
    const conversations = useConversations({ linkId, api, access, drafts, open });
    const confirmations = useConfirmations({ linkId, api, access, conversations, open });
    const tasks = useTasks({ linkId, api, access, confirmations, announcements, open });
    const reply = useReply({ linkId, api, access, conversations, confirmations, tasks, announcements, drafts });

    const actions = useStableActions({
        /** Deletes a conversation with what it has in every part; `keep` says what happens to its tasks. */
        async remove(id: string, keep?: boolean) {
            try {
                await api.remove(id, keep);
            } catch (error) {
                access.actions.fail(error);
                return false;
            }
            reply.actions.drop(id);
            await Promise.all([conversations.actions.drop(id), tasks.actions.refresh()]);
            toast.success(t("deleted"));
            return true;
        },
    });
    return {
        linkId,
        announcements,
        access,
        conversations,
        confirmations,
        tasks,
        reply,
        /** What awaits the Person, counted in the Tasks tab and on the launcher */
        attention: tasks.list.filter((task) => activeTask(task.status)).length + confirmations.list.filter((c) => isOpen(c)).length,
        actions,
    };
}
export type AssistantChat = ReturnType<typeof useAssistantChat>;
