"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import type { WhatsAppOptOut } from "@/features/whatsapp/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { AccessCard } from "../../access-card";
import { AccessResult } from "../../access-result";
import { confirmWhatsAppOptOutAction } from "./actions";

export function WhatsAppOptOutCard({ token, view }: { token: string; view: WhatsAppOptOut }) {
    const t = useTranslations("WhatsAppOptOut");
    const call = useServerAction();
    const [turnedOff, setTurnedOff] = useState(false);
    const [pending, start] = useTransition();

    function confirm() {
        start(async () => {
            const result = await call(confirmWhatsAppOptOutAction, token);
            if (result.ok) setTurnedOff(true);
            else toastFailure(result);
        });
    }

    if (turnedOff) return <AccessResult title={t("off")} />;
    // Opened with them already off, the page did not change: the focus stays
    if (view.optedOut) return <AccessCard title={t("off")} />;
    return (
        <AccessCard title={t("title")} description={t(view.guardian ? "guardianIntro" : "intro", { name: view.person.name })}>
            <PendingButton onClick={confirm} pending={pending}>
                {t("confirm")}
            </PendingButton>
        </AccessCard>
    );
}
