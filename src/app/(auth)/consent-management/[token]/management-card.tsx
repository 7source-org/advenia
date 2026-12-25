"use client";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { useTranslations } from "next-intl";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { TypedConfirmDialog } from "@/components/typed-confirm-dialog";
import { WhatsAppAuthorizationForm, showsWhatsAppAuthorization } from "@/components/privacy/whatsapp-authorization-form";
import type { ConsentManagement, WhatsAppAuthorization } from "@/features/privacy/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { AccessCard } from "../../access-card";
import { authorizeManagedWhatsAppAction, removeManagedDataAction, revokeManagedConsentAction } from "./actions";
import { WhatsAppDestinationsForm } from "./whatsapp-destinations-form";
export function ManagementCard({
    token,
    data,
    consentedNotice,
    currentNotice,
    authorization,
}: {
    token: string;
    data: Pick<ConsentManagement, "person" | "consent" | "whatsAppDestinations"> & { church: string };
    /** The Privacy notices, rendered by the page: here they would bring the phone library */
    consentedNotice: ReactNode;
    currentNotice: ReactNode;
    authorization: WhatsAppAuthorization;
}) {
    const t = useTranslations("ConsentManagement");
    const consent = useTranslations("Consent");
    const myChurches = useTranslations("MyChurches");
    const call = useServerAction();
    const [dialog, setDialog] = useState<"revoke" | "remove" | null>(null);
    const [done, setDone] = useState<"revoked" | "removed" | null>(null);
    const { church } = data;
    return (
        <AccessCard title={t("title")} description={done ? undefined : t("description", { name: data.person.name, church })}>
            {done ? (
                <p role="status">{t(done)}</p>
            ) : (
                <>
                    <p>{consent(`states.${data.consent.state}`)}</p>
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold">{t("consentedNotice")}</h2>
                        {consentedNotice}
                    </section>
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold">{t("currentNotice")}</h2>
                        {currentNotice}
                    </section>
                    {showsWhatsAppAuthorization(authorization) && (
                        <WhatsAppAuthorizationForm
                            church={church}
                            name={data.person.name}
                            minor={data.whatsAppDestinations !== null}
                            initial={authorization}
                            save={(input) => call(authorizeManagedWhatsAppAction, token, input)}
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
                            const result = await call(revokeManagedConsentAction, token);
                            if (!result.ok) return result;
                            setDone("revoked");
                            return result;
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
                        onConfirm={async (confirmation) => {
                            const result = await call(removeManagedDataAction, token, { confirmation });
                            if (!result.ok) return result;
                            setDone("removed");
                            return result;
                        }}
                    />
                </>
            )}
        </AccessCard>
    );
}
