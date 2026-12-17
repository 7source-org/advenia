"use client";
import { useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { AccessChange, Change, Identity } from "@/features/assistant/schemas";

// Keep API credentials and private preferences out of development Server Action logs.
export function useAssistantSave() {
    const [busy, start] = useTransition();
    const errors = useTranslations("Errors");
    const t = useTranslations("Assistant");
    function save(url: string, updatedAt: string, change: Change | AccessChange | Partial<Identity>, done: (data: unknown) => void) {
        start(async () => {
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
                    toast.error(errors.has(key) ? errors(key) : errors("invalidData"));
                    return;
                }
                done(body);
                toast.success(t("saved"));
            } catch {
                toast.error(errors("internal"));
            }
        });
    }
    return { busy, save };
}
