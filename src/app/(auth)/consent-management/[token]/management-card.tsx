"use client";
import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { Button, buttonVariants } from "@/components/ui/button";
import { TypedConfirmDialog } from "@/components/typed-confirm-dialog";
import { WhatsAppAuthorizationForm, showsWhatsAppAuthorization } from "@/components/privacy/whatsapp-authorization-form";
import type { ConsentManagement, WhatsAppAuthorization } from "@/features/privacy/schemas";
import { authorizeManagedWhatsAppAction, removeManagedDataAction, revokeManagedConsentAction } from "./actions";
import { WhatsAppDestinationsForm } from "./whatsapp-destinations-form";
export function ManagementCard({
    token,
    data,
    authorization,
}: {
    token: string;
    data: ConsentManagement;
    authorization: WhatsAppAuthorization;
}) {
    const t = useTranslations("ConsentManagement");
    const consent = useTranslations("Consent");
    const myChurches = useTranslations("MyChurches");
    const common = useTranslations("Common");
    const [dialog, setDialog] = useState<"revoke" | "remove" | null>(null);
    const [done, setDone] = useState<"revoked" | "removed" | null>(null);
    const church = data.notice.church.name;
    return (
        <article className="privacy-management flex w-full flex-col gap-6 rounded-xl border bg-card p-6 text-card-foreground">
            <h1 className="type-title">{t("title")}</h1>
            {done ? (
                <p role="status">{t(done)}</p>
            ) : (
                <>
                    <p>{t("description", { name: data.person.name, church })}</p>
                    <p>{consent(`states.${data.consent.state}`)}</p>
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold">{t("consentedNotice")}</h2>
                        <PrivacyNoticeView notice={data.consentedNotice} />
                    </section>
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold">{t("currentNotice")}</h2>
                        <PrivacyNoticeView notice={data.notice} />
                    </section>
                    {showsWhatsAppAuthorization(authorization) && (
                        <WhatsAppAuthorizationForm
                            church={church}
                            name={data.person.name}
                            minor={data.whatsAppDestinations !== null}
                            initial={authorization}
                            save={(input) => authorizeManagedWhatsAppAction(token, input)}
                        />
                    )}
                    {data.whatsAppDestinations && (
                        <WhatsAppDestinationsForm token={token} name={data.person.name} initial={data.whatsAppDestinations} />
                    )}
                    <div className="flex flex-wrap gap-2">
                        <Link className={buttonVariants({ variant: "outline" })} href={`/consent-management/${token}/data`}>
                            {t("seeData")}
                        </Link>
                        <a className={buttonVariants({ variant: "outline" })} href={`/api/v1/consent-management/${token}/data`}>
                            {t("download")}
                        </a>
                        <Button variant="outline" onClick={() => setDialog("revoke")}>
                            {t("revoke")}
                        </Button>
                    </div>
                    <p className="text-sm text-muted-foreground">{t("revokeExplanation")}</p>
                    <Button variant="destructive" className="self-start" onClick={() => setDialog("remove")}>
                        {t("remove")}
                    </Button>
                    <ConfirmDialog
                        open={dialog === "revoke"}
                        onOpenChange={(open) => !open && setDialog(null)}
                        title={t("revoke")}
                        description={t("revokeExplanation")}
                        destructive
                        onConfirm={async () => {
                            const result = await revokeManagedConsentAction(token);
                            if (!result.ok) return void toast.error(result.error);
                            setDone("revoked");
                        }}
                    />
                    <TypedConfirmDialog
                        open={dialog === "remove"}
                        onOpenChange={(open) => !open && setDialog(null)}
                        expected={church}
                        title={t("remove")}
                        description={t("removeExplanation")}
                        label={t("confirmation", { church })}
                        hint={myChurches("typeName", { church })}
                        confirmLabel={t("remove")}
                        pendingLabel={common("pleaseWait")}
                        onConfirm={async (confirmation) => {
                            const result = await removeManagedDataAction(token, { confirmation });
                            if (!result.ok) {
                                toast.error(result.error);
                                return false;
                            }
                            setDone("removed");
                            return true;
                        }}
                    />
                </>
            )}
        </article>
    );
}
