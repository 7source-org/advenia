"use client";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toastFailure } from "@/components/action-failure";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { StopReminders } from "@/features/stop-reminders/schemas";
import { useServerAction } from "@/hooks/use-server-action";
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
        <Card className="w-full">
            <CardHeader>
                <h1 className="type-title">{t("title")}</h1>
                <p>{t("intro", { name: view.person.name })}</p>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
                <p className="text-muted-foreground">{t("essential")}</p>
                {view.receiveReminders ? (
                    <div>
                        <Button onClick={confirm} disabled={pending}>
                            {t("confirm")}
                        </Button>
                    </div>
                ) : (
                    <p role="status" className="font-semibold">
                        {t("stopped")}
                    </p>
                )}
            </CardContent>
        </Card>
    );
}
