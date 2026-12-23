"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toastFailure } from "@/components/action-failure";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { WhatsAppOptOut } from "@/features/whatsapp/schemas";
import { useServerAction } from "@/hooks/use-server-action";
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
        <Card className="w-full">
            <CardHeader>
                <h1 className="type-title">{t("title")}</h1>
                <p>{t(initial.guardian ? "guardianIntro" : "intro", { name: initial.person.name })}</p>
            </CardHeader>
            <CardContent>
                {!optedOut ? (
                    <Button onClick={confirm} disabled={pending}>
                        {t("confirm")}
                    </Button>
                ) : (
                    <p role="status">{t("off")}</p>
                )}
            </CardContent>
        </Card>
    );
}
