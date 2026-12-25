"use client";
import { useTranslations } from "next-intl";
import { type ReactNode, useState, useTransition } from "react";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import type { StopReminders } from "@/features/stop-reminders/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { AccessCard } from "../../access-card";
import { AccessResult } from "../../access-result";
import { confirmStopRemindersAction } from "./actions";

/** Whose reminders the link stops; only the button turns them off (opening the link changes nothing). */
export function StopRemindersCard({ token, view }: { token: string; view: StopReminders }) {
    const t = useTranslations("StopReminders");
    const call = useServerAction();
    const [stopped, setStopped] = useState(false);
    const [pending, start] = useTransition();
    const confirm = () =>
        start(async () => {
            const result = await call(confirmStopRemindersAction, token);
            if (result.ok) setStopped(true);
            else toastFailure(result);
        });

    if (stopped || !view.receiveReminders) {
        // Opened with the reminders already off, the page did not change: the focus stays
        const Card = stopped ? AccessResult : AccessCard;
        const settings = (text: ReactNode) => (
            <a href="/settings" className="underline underline-offset-4">
                {text}
            </a>
        );
        return (
            <Card title={t("stopped")} description={t.rich("stoppedNext", { settings })}>
                <p className="text-muted-foreground">{t("essential")}</p>
            </Card>
        );
    }

    return (
        <AccessCard title={t("title")} description={t("intro", { name: view.person.name })}>
            <p className="text-muted-foreground">{t("essential")}</p>
            <div>
                <PendingButton onClick={confirm} pending={pending}>
                    {t("confirm")}
                </PendingButton>
            </div>
        </AccessCard>
    );
}
