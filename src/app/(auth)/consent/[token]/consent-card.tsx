"use client";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { WhatsAppAuthorizationForm, showsWhatsAppAuthorization } from "@/components/privacy/whatsapp-authorization-form";
import type { ConsentPage, WhatsAppAuthorization } from "@/features/privacy/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { answerConsentAction, authorizeRequestedWhatsAppAction } from "./actions";
type ConsentCardProps = {
    token: string;
    /** The Instance's public address, for the link the person keeps */
    appUrl: string;
    data: ConsentPage;
    authorization: WhatsAppAuthorization;
};
export function ConsentCard({ token, appUrl, data, authorization }: ConsentCardProps) {
    const t = useTranslations("Consent");
    const call = useServerAction();
    const [guardianConfirmed, setGuardianConfirmed] = useState(false);
    const [pending, start] = useTransition();
    const [confirming, setConfirming] = useState(false);
    const [answer, setAnswer] = useState<{ manageToken: string | null } | null | undefined>();
    // Only an answer given without a Login has a private link: with one, consent is managed in My Churches
    const privateLink = answer?.manageToken ? `${appUrl}/consent-management/${answer.manageToken}` : null;
    const copyPrivateLink = async (link: string) => {
        try {
            await navigator.clipboard.writeText(link);
            toast.success(t("linkCopied"));
        } catch {
            toast.error(t("linkCopyFailed"));
        }
    };
    const submit = async (give: boolean) => {
        const result = await call(
            answerConsentAction,
            token,
            { language: data.notice.language, version: data.notice.version, guardianConfirmed },
            give,
        );
        if (result.ok) setAnswer(result.data);
        return result;
    };
    const give = () =>
        start(async () => {
            const result = await submit(true);
            if (!result.ok) toastFailure(result);
        });
    return (
        <Card className="w-full">
            <CardHeader>
                <h1 className="type-title">{t("title")}</h1>
                <p>{t(data.minor ? "forMinor" : "forPerson", { church: data.notice.church.name, name: data.person.name })}</p>
            </CardHeader>
            <CardContent className="flex flex-col gap-6">
                {answer === undefined ? (
                    <>
                        <PrivacyNoticeView notice={data.notice} />
                        {data.minor && (
                            <Field orientation="horizontal">
                                <Checkbox
                                    id="guardian-confirmation"
                                    aria-labelledby="guardian-confirmation-label"
                                    checked={guardianConfirmed}
                                    onCheckedChange={(checked) => setGuardianConfirmed(checked === true)}
                                />
                                <FieldLabel id="guardian-confirmation-label" htmlFor="guardian-confirmation">
                                    {t("guardianConfirmation")}
                                </FieldLabel>
                            </Field>
                        )}
                        <p className="text-sm text-muted-foreground">{t("refuseExplanation")}</p>
                        <div className="flex gap-2">
                            <Button disabled={pending || (data.minor && !guardianConfirmed)} onClick={give}>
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
                        {showsWhatsAppAuthorization(authorization) && (
                            <WhatsAppAuthorizationForm
                                church={data.notice.church.name}
                                name={data.person.name}
                                minor={data.minor}
                                initial={authorization}
                                save={(input) => call(authorizeRequestedWhatsAppAction, token, input)}
                            />
                        )}
                    </>
                ) : (
                    <div role="status" className="flex flex-col gap-4">
                        <p>{t(answer ? "given" : "refused")}</p>
                        {answer && (
                            <>
                                {privateLink && (
                                    <>
                                        <p>{t("keepLink")}</p>
                                        <p className="text-sm break-all">{privateLink}</p>
                                        <Button type="button" onClick={() => copyPrivateLink(privateLink)}>
                                            {t("copy")}
                                        </Button>
                                    </>
                                )}
                                <a className={buttonVariants({ variant: "outline" })} href={privateLink ?? "/settings/churches"}>
                                    {t("manage")}
                                </a>
                            </>
                        )}
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
