"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import type { WhatsAppOptOut } from "@/features/whatsapp/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { AccessCard } from "../../access-card";
import { confirmWhatsAppOptOutAction } from "./actions";

export function WhatsAppOptOutCard({ token, initial }: { token: string; initial: WhatsAppOptOut }) {
    const t = useTranslations("WhatsAppOptOut");
    const call = useServerAction();
    const [optedOut, setOptedOut] = useState(initial.optedOut);
    const [pending, start] = useTransition();

    function confirm() {
        start(async () => {
            const result = await call(confirmWhatsAppOptOutAction, token);
            if (result.ok) setOptedOut(result.data.optedOut);
            else toastFailure(result.code ? result : { error: t("failed") });
        });
    }

    return (
        <AccessCard title={t("title")} description={t(initial.guardian ? "guardianIntro" : "intro", { name: initial.person.name })}>
            {!optedOut ? (
                <PendingButton onClick={confirm} pending={pending}>
                    {t("confirm")}
                </PendingButton>
            ) : (
                <p role="status">{t("off")}</p>
            )}
        </AccessCard>
    );
}
