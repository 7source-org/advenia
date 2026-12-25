"use client";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import type { StopReminders } from "@/features/stop-reminders/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { AccessCard } from "../../access-card";
import { confirmStopRemindersAction } from "./actions";

/** Whose reminders the link stops; only the button turns them off (opening the link changes nothing). */
export function StopRemindersCard({ token, initial }: { token: string; initial: StopReminders }) {
    const t = useTranslations("StopReminders");
    const call = useServerAction();
    const [view, setView] = useState(initial);
    const [pending, start] = useTransition();
    const confirm = () =>
        start(async () => {
            const result = await call(confirmStopRemindersAction, token);
            if (!result.ok) {
                toastFailure(result);
                return;
            }
            setView(result.data);
        });

    return (
        <AccessCard title={t("title")} description={t("intro", { name: view.person.name })}>
            <p className="text-muted-foreground">{t("essential")}</p>
            {view.receiveReminders ? (
                <div>
                    <PendingButton onClick={confirm} pending={pending}>
                        {t("confirm")}
                    </PendingButton>
                </div>
            ) : (
                <p role="status" className="font-semibold">
                    {t("stopped")}
                </p>
            )}
        </AccessCard>
    );
}
