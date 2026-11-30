"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/confirm-dialog";
import type { ConsentAnswer } from "@/features/privacy/schemas";
import { answerOwnConsentAction } from "@/app/(app)/settings/churches/actions";
export function OwnConsentActions({ churchId, answer }: { churchId: string; answer: ConsentAnswer }) {
    const t = useTranslations("Consent");
    const router = useRouter();
    const [confirming, setConfirming] = useState(false);
    const [pending, start] = useTransition();
    async function submit(give: boolean) {
        const result = await answerOwnConsentAction(churchId, answer, give);
        if (!result.ok) {
            toast.error(result.error);
            return;
        }
        toast.success(t(give ? "given" : "refused"));
        if (give) router.refresh();
        else router.replace("/settings/churches");
    }
    return (
        <>
            <p className="text-sm text-muted-foreground">{t("refuseExplanation")}</p>
            <div className="flex gap-2">
                <Button disabled={pending} onClick={() => start(() => submit(true))}>
                    {t("give")}
                </Button>
                <Button variant="outline" disabled={pending} onClick={() => setConfirming(true)}>
                    {t("refuse")}
                </Button>
            </div>
            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title={t("refuseTitle")}
                description={t("refuseExplanation")}
                destructive
                confirmLabel={t("refuse")}
                onConfirm={() => submit(false)}
            />
        </>
    );
}
