"use client";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { ConsentPage } from "@/features/privacy/schemas";
import { answerConsentAction } from "./actions";
export function ConsentCard({ token, data }: { token: string; data: ConsentPage }) {
    const t = useTranslations("Consent");
    const [pending, start] = useTransition();
    const [confirming, setConfirming] = useState(false);
    const [answer, setAnswer] = useState<{ manageToken: string } | null | undefined>();
    const manageUrl = answer ? `/consent-management/${answer.manageToken}` : "";
    const submit = async (give: boolean) => {
        const result = await answerConsentAction(token, { language: data.notice.language, version: data.notice.version }, give);
        if (!result.ok) {
            toast.error(result.error);
            return;
        }
        setAnswer(result.data);
    };
    return (
        <Card className="w-full">
            <CardHeader>
                <h1 className="type-title">{t("title")}</h1>
                <p>{t("forPerson", { church: data.notice.church.name, name: data.person.name })}</p>
            </CardHeader>
            <CardContent className="flex flex-col gap-6">
                {answer === undefined ? (
                    <>
                        <PrivacyNoticeView notice={data.notice} />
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
                            confirmLabel={t("refuse")}
                            destructive
                            onConfirm={() => submit(false)}
                        />
                    </>
                ) : (
                    <div role="status" className="flex flex-col gap-4">
                        <p>{t(answer ? "given" : "refused")}</p>
                        {answer && (
                            <>
                                <p>{t("keepLink")}</p>
                                <a className={buttonVariants({ variant: "outline" })} href={`/consent-management/${answer.manageToken}`}>
                                    {t("manage")}
                                </a>
                                <p className="break-all text-sm">{manageUrl}</p>
                            </>
                        )}
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
