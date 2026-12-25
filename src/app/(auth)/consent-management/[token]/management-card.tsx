"use client";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { useTranslations } from "next-intl";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FileDownload } from "@/components/file-download";
import { Button, buttonVariants } from "@/components/ui/button";
import { TypedConfirmDialog } from "@/components/typed-confirm-dialog";
import { WhatsAppAuthorizationForm, showsWhatsAppAuthorization } from "@/components/privacy/whatsapp-authorization-form";
import type { ConsentManagement, WhatsAppAuthorization } from "@/features/privacy/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { AccessCard } from "../../access-card";
import { AccessResult } from "../../access-result";
import { authorizeManagedWhatsAppAction, removeManagedDataAction, revokeManagedConsentAction } from "./actions";
import { WhatsAppDestinationsForm } from "./whatsapp-destinations-form";
export function ManagementCard({
    token,
    data,
    notices,
    authorization,
}: {
    token: string;
    data: Pick<ConsentManagement, "person" | "consent" | "whatsAppDestinations"> & { church: string };
    /** The Privacy notices, rendered by the page: here they would bring the phone library. Long, so they come last */
    notices: ReactNode;
    authorization: WhatsAppAuthorization;
}) {
    const t = useTranslations("ConsentManagement");
    const consent = useTranslations("Consent");
    const myChurches = useTranslations("MyChurches");
    const call = useServerAction();
    const [dialog, setDialog] = useState<"revoke" | "remove" | null>(null);
    const [done, setDone] = useState<"revoked" | "removed" | null>(null);
    const { church } = data;
    if (done) return <AccessResult title={t(done)} description={t("linkEnded")} />;
    return (
        <AccessCard title={t("title")} description={t("description", { name: data.person.name, church })}>
            <p>{consent(`states.${data.consent.state}`)}</p>
            <div className="flex flex-wrap gap-2">
                {/* Never read ahead of the click: the service counts each reading */}
                <Link className={buttonVariants({ variant: "outline" })} href={`/consent-management/${token}/data`} prefetch={false}>
                    {t("seeData")}
                </Link>
                <FileDownload
                    path={`/api/v1/consent-management/${token}/data`}
                    format="json"
                    fallbackName="church-data.json"
                    size="default"
                    texts={{
                        label: t("download"),
                        failed: t("downloadFailed"),
                        tooMany: (seconds) => t("tooManyReadings", { minutes: Math.ceil(seconds / 60) }),
                    }}
                />
                <Button variant="outline" onClick={() => setDialog("revoke")}>
                    {t("revoke")}
                </Button>
            </div>
            <p className="text-sm text-muted-foreground">{t("revokeExplanation")}</p>
            <Button variant="destructive" className="self-start" onClick={() => setDialog("remove")}>
                {t("remove")}
            </Button>
            {showsWhatsAppAuthorization(authorization) && (
                <WhatsAppAuthorizationForm
                    church={church}
                    name={data.person.name}
                    minor={data.whatsAppDestinations !== null}
                    authorization={authorization}
                    save={(input) => call(authorizeManagedWhatsAppAction, token, input)}
                />
            )}
            {data.whatsAppDestinations && (
                <WhatsAppDestinationsForm token={token} name={data.person.name} destinations={data.whatsAppDestinations} />
            )}
            {notices}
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
        </AccessCard>
    );
}
