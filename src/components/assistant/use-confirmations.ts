import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { usePrivatePages } from "@/hooks/use-private-pages";
import { usePrivateCache, usePrivateRead } from "@/hooks/use-private-read";
import { useStableActions } from "@/hooks/use-stable-actions";
import { type ChatApi, ChatApiError, chatPaths, type Confirmation } from "./chat-api";
import type { ChatAccess } from "./use-access";
import type { ChatConversations } from "./use-conversations";

/** How often confirmations are checked again while the chat is open: a change elsewhere can invalidate one. */
const every = 15_000;
/** Whether a confirmation still asks something of the Person: approval, or a look at what changed. */
export const isOpen = (c: Confirmation, now = Date.now()) =>
    c.status === "pending" || (c.status === "invalidated" && Date.parse(c.expiresAt) > now);

const none: Confirmation[] = [];

type Props = { linkId: string; api: ChatApi; access: ChatAccess; conversations: ChatConversations; open: boolean };

/** What awaits the Person's approval in this Link, and what became of it. */
export function useConfirmations({ linkId, api, access, conversations, open }: Props) {
    const scope = { linkId };
    const paths = chatPaths(linkId);
    const cache = usePrivateCache(scope);
    const t = useTranslations("AssistantChat");
    const errors = useTranslations("Errors");
    /** What is announced at once (`aria-live="assertive"`): a confirmation invalidated */
    const [urgent, setUrgent] = useState("");

    type Recent = { data: Confirmation[]; pagination: { total: number } };
    const recent = usePrivateRead<Recent>(scope, paths.recentConfirmations, { every, paused: !open });
    // Past the first page of all, only the open ones matter.
    const older = usePrivatePages<Confirmation>(scope, paths.openConfirmations, {
        enabled: !!recent.data && recent.data.pagination.total > recent.data.data.length,
        all: true,
        every,
        paused: !open,
    });
    const list = useMemo(
        () => (recent.data ? [...new Map([...recent.data.data, ...(older.data ?? none)].map((c) => [c.id, c])).values()] : none),
        [recent.data, older.data],
    );
    // A confirmation that was pending and is now invalidated is announced at once.
    const [seen, setSeen] = useState(list);
    if (list !== seen) {
        setSeen(list);
        const changed = list.find((c) => c.status === "invalidated" && seen.some((was) => was.id === c.id && was.status === "pending"));
        if (changed) setUrgent(t("confirmationInvalidated", { title: changed.title }));
    }

    const refresh = () => Promise.all([recent.refresh(), older.refresh()]);
    /** Approves or rejects a confirmation, then shows what happened (the conversation tells it too). */
    async function decide(run: () => Promise<Confirmation>) {
        try {
            const decided = await run();
            if (decided.status === "executed") toast.success(decided.outcome?.text ?? t("approved"));
            else if (decided.status === "failed") {
                const key = ("codes." + (decided.outcome?.code ?? "")) as Parameters<typeof errors.has>[0];
                toast.error(errors.has(key) ? errors(key) : (decided.outcome?.text ?? t("failed", { name: access.name })));
            } else if (decided.status === "rejected") toast.success(t("rejected"));
            return decided;
        } catch (error) {
            if (error instanceof ChatApiError && error.code === "AI_CONFIRMATION_INVALIDATED")
                setUrgent(errors("codes.AI_CONFIRMATION_INVALIDATED"));
            else access.actions.fail(error);
            return null;
        } finally {
            await refresh();
            const { id } = conversations.actions.current();
            if (id) await cache.refresh(paths.messages(id));
        }
    }
    const actions = useStableActions({
        refresh,
        approve: (id: string) => decide(() => api.approve(id)),
        approveSecurely: (id: string, secrets: Record<string, string>, acknowledged?: boolean) =>
            decide(() => api.approveSecurely(id, secrets, acknowledged)),
        reject: (id: string) => decide(() => api.reject(id)),
    });
    return { list, urgent, actions };
}
export type ChatConfirmations = ReturnType<typeof useConfirmations>;
