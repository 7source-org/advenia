"use client";
import { useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import type { AccessChange, Change, Identity } from "@/features/assistant/schemas";
import { useApiRequest } from "@/hooks/use-api-request";
import type { ConfirmResult } from "@/hooks/use-confirm";

type Save = [
    url: string,
    updatedAt: string,
    change: Change | AccessChange | Partial<Identity>,
    done: (data: unknown) => void | Promise<void>,
];

/**
 * Saves the assistant's settings through the API. `send` gives the refusal back, for a form to show in its place or a
 * confirmation in its dialog. `save` is for a control with no place of its own: `busy` while it runs, a toast for a refusal.
 */
// Keep API credentials and private preferences out of development Server Action logs.
export function useAssistantSave() {
    const [busy, start] = useTransition();
    const request = useApiRequest();
    const t = useTranslations("Assistant");
    async function send(...[url, version, change, done]: Save): Promise<ConfirmResult> {
        const headers = { "Idempotency-Key": crypto.randomUUID() };
        const result = await request<unknown>(url, { method: "PATCH", version, body: change, headers });
        if (!result.ok) return result;
        // Not awaited: what it reads besides is no part of the save
        void done(result.data);
        toast.success(t("saved"));
        return { ok: true };
    }
    function save(...args: Save) {
        start(async () => {
            const result = await send(...args);
            if (!result.ok) toastFailure(result);
        });
    }
    return { busy, save, send };
}
