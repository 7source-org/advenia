"use client";
import { type ReactNode, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { GuardianConfirmation, useGuardianConfirmation } from "@/components/privacy/guardian-confirmation";
import { WhatsAppAuthorizationForm, showsWhatsAppAuthorization } from "@/components/privacy/whatsapp-authorization-form";
import type { ConsentPage, WhatsAppAuthorization } from "@/features/privacy/schemas";
import type { ConfirmResult } from "@/hooks/use-confirm";
import { useCopy } from "@/hooks/use-copy";
import { useServerAction } from "@/hooks/use-server-action";
import { AccessCard } from "../../access-card";
import { AccessResult, ContentChanged } from "../../access-result";
import { answerConsentAction, authorizeRequestedWhatsAppAction } from "./actions";
type ConsentCardProps = {
    token: string;
    /** The Instance's public address, for the link the person keeps */
    appUrl: string;
    data: Pick<ConsentPage, "person" | "minor"> & { notice: Pick<ConsentPage["notice"], "church" | "language" | "version"> };
    /** The Privacy notice, rendered by the page: here it would bring the phone library */
    notice: ReactNode;
    /** What the Church says that changed in it, for whoever had the one before on the page */
    whatChanged: ReactNode;
    authorization: WhatsAppAuthorization;
};
export function ConsentCard({ token, appUrl, data, notice, whatChanged, authorization }: ConsentCardProps) {
    const t = useTranslations("Consent");
    const tCommon = useTranslations("Common");
    const call = useServerAction();
    const router = useRouter();
    const guardian = useGuardianConfirmation(data.minor);
    const { copied, failed, copy: copyToClipboard } = useCopy();
    const privateLinkRef = useRef<HTMLParagraphElement>(null);
    const [pending, start] = useTransition();
    const [confirming, setConfirming] = useState(false);
    /** How many times the notice had changed when the answer arrived: each one is said anew */
    const [noticeChanges, setNoticeChanges] = useState(0);
    const [answer, setAnswer] = useState<{ manageToken: string | null } | null | undefined>();
    // Only an answer given without a Login has a private link: with one, consent is managed in My Churches
    const privateLink = answer?.manageToken ? `${appUrl}/consent-management/${answer.manageToken}` : null;
    const copyPrivateLink = async (link: string) => {
        const ok = await copyToClipboard(link, privateLinkRef.current);
        if (ok) toast.success(t("linkCopied"));
    };
    const submit = async (give: boolean): Promise<ConfirmResult> => {
        const result = await call(
            answerConsentAction,
            token,
            { language: data.notice.language, version: data.notice.version, guardianConfirmed: guardian.confirmed },
            give,
        );
        if (result.ok) setAnswer(result.data);
        if (result.ok || result.code !== "CONSENT_NOTICE_CHANGED") return result;
        setConfirming(false);
        // The new notice and what is said of it appear together
        start(() => {
            setNoticeChanges((changes) => changes + 1);
            // eslint-disable-next-line advenia/refresh-with-reason -- a refused action revalidates nothing
            router.refresh();
        });
        return { ok: false };
    };
    const give = () => {
        if (!guardian.given()) return;
        start(async () => {
            const result = await submit(true);
            if (!result.ok && result.error) toastFailure(result);
        });
    };
    if (answer !== undefined) {
        return (
            <AccessResult title={t(answer ? "given" : "refused")} description={answer ? undefined : t("refusedNext")}>
                {answer && (
                    <>
                        {privateLink && (
                            <>
                                <p>{t("keepLink")}</p>
                                <p ref={privateLinkRef} translate="no" className="text-base break-all">
                                    {privateLink}
                                </p>
                                <p role="status" className={failed ? "text-sm text-muted-foreground" : "sr-only"}>
                                    {failed ? tCommon("copyFailed") : ""}
                                </p>
                                <Button type="button" onClick={() => copyPrivateLink(privateLink)}>
                                    {copied ? tCommon("copied") : t("copy")}
                                </Button>
                            </>
                        )}
                        <a className={buttonVariants({ variant: "outline" })} href={privateLink ?? "/settings/churches"}>
                            {t("manage")}
                        </a>
                    </>
                )}
            </AccessResult>
        );
    }
    return (
        <AccessCard
            title={t("title")}
            description={t(data.minor ? "forMinor" : "forPerson", { church: data.notice.church.name, name: data.person.name })}>
            {notice}
            {data.minor && <GuardianConfirmation {...guardian.box} />}
            <p className="text-sm text-muted-foreground">{t("refuseExplanation")}</p>
            {noticeChanges > 0 && (
                <ContentChanged key={noticeChanges}>
                    {t("noticeChanged", { version: data.notice.version })}
                    {whatChanged}
                </ContentChanged>
            )}
            <div className="flex gap-2">
                <PendingButton pending={pending} onClick={give}>
                    {t("give")}
                </PendingButton>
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
                    authorization={authorization}
                    save={(input) => call(authorizeRequestedWhatsAppAction, token, input)}
                />
            )}
        </AccessCard>
    );
}
