"use client";
import { useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { AccessChange, Change, Identity } from "@/features/assistant/schemas";
import type { ConfirmResult } from "@/hooks/use-confirm";

type Save = [
    url: string,
    updatedAt: string,
    change: Change | AccessChange | Partial<Identity>,
    done: (data: unknown) => void | Promise<void>,
];

/**
 * Saves the assistant's settings through the API. `save` is a form's: `busy` while it runs, a toast for a refusal.
 * `send` is a confirmation's, which shows both itself.
 */
// Keep API credentials and private preferences out of development Server Action logs.
export function useAssistantSave() {
    const [busy, start] = useTransition();
    const errors = useTranslations("Errors");
    const t = useTranslations("Assistant");
    async function send(...[url, updatedAt, change, done]: Save): Promise<ConfirmResult> {
        try {
            const response = await fetch(url, {
                method: "PATCH",
                headers: {
                    "Content-Type": "application/json",
                    "If-Match": '"' + Date.parse(updatedAt) + '"',
                    "Idempotency-Key": crypto.randomUUID(),
                },
                body: JSON.stringify(change),
            });
            const body = await response.json();
            if (!response.ok) {
                const key = ("codes." + body.error.code) as Parameters<typeof errors.has>[0];
                return { ok: false, error: errors.has(key) ? errors(key) : errors("invalidData") };
            }
            // Not awaited: what it reads besides is no part of the save
            void done(body);
            toast.success(t("saved"));
            return { ok: true };
        } catch {
            return { ok: false, error: errors("internal") };
        }
    }
    function save(...args: Save) {
        start(async () => {
            const result = await send(...args);
            if (!result.ok) toast.error(result.error);
        });
    }
    return { busy, save, send };
}
