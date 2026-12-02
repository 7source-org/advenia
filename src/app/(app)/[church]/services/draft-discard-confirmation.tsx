"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { draftDiscardDetailsSchema } from "@/features/services/schemas";
import type { ActionResult } from "@/lib/action";

export function useDraftDiscardConfirmation() {
    const [pending, setPending] = useState<(() => Promise<void>) | null>(null);
    function requireConfirmation<T>(result: ActionResult<T>, retry: (ids: string[]) => Promise<void>) {
        if (result.ok || result.code !== "SERVICE_DRAFT_DISCARD_REQUIRED") return false;
        const details = draftDiscardDetailsSchema.safeParse(result.details);
        if (!details.success) return false;
        setPending(() => () => retry(details.data.draftIds));
        return true;
    }
    return { pending, setPending, requireConfirmation };
}

export function DraftDiscardConfirmation({ confirmation }: { confirmation: ReturnType<typeof useDraftDiscardConfirmation> }) {
    const t = useTranslations("Schedules");
    return (
        <ConfirmDialog
            open={Boolean(confirmation.pending)}
            onOpenChange={(open) => {
                if (!open) confirmation.setPending((current) => (current === confirmation.pending ? null : current));
            }}
            title={t("discardAffectedTitle")}
            description={t("discardAffectedDescription")}
            confirmLabel={t("discardAffectedConfirm")}
            destructive
            onConfirm={async () => {
                await confirmation.pending?.();
            }}
        />
    );
}
