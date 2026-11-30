"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { TypedConfirmDialog } from "@/components/typed-confirm-dialog";
import { OwnConsentActions } from "@/components/privacy/own-consent-actions";
import { Button } from "@/components/ui/button";
import type { MyChurchDetails } from "@/features/privacy/schemas";
import { leaveChurchAction, revokeOwnConsentAction } from "../actions";
export function MyChurchActions({ details }: { details: MyChurchDetails }) {
    const t = useTranslations("MyChurches");
    const common = useTranslations("Common");
    const management = useTranslations("ConsentManagement");
    const router = useRouter();
    const [revoking, setRevoking] = useState(false);
    const [leaving, setLeaving] = useState(false);
    const { data, notice, actions } = details;
    if (data.link.minor) return <p className="rounded-xl border bg-muted p-4">{t("guardian")}</p>;
    return (
        <div className="print-hidden flex flex-col gap-4">
            {actions.answerConsent && notice && (
                <OwnConsentActions churchId={data.church.id} answer={{ version: notice.version, language: notice.language }} />
            )}
            <div className="flex flex-wrap gap-2">
                {actions.revokeConsent && (
                    <Button variant="outline" onClick={() => setRevoking(true)}>
                        {management("revoke")}
                    </Button>
                )}
                {actions.leave && (
                    <Button variant="destructive" onClick={() => setLeaving(true)}>
                        {t("leave")}
                    </Button>
                )}
            </div>
            <ConfirmDialog
                open={revoking}
                onOpenChange={setRevoking}
                title={management("revoke")}
                description={management("revokeExplanation")}
                destructive
                onConfirm={async () => {
                    const result = await revokeOwnConsentAction(data.church.id);
                    if (!result.ok) {
                        toast.error(result.error);
                        return;
                    }
                    toast.success(t("revoked"));
                    router.refresh();
                }}
            />
            <TypedConfirmDialog
                open={leaving}
                onOpenChange={setLeaving}
                expected={data.church.name}
                title={t("leave")}
                description={management("removeExplanation")}
                label={management("confirmation", { church: data.church.name })}
                hint={t("typeName", { church: data.church.name })}
                confirmLabel={t("leave")}
                pendingLabel={common("pleaseWait")}
                onConfirm={async (confirmation) => {
                    const result = await leaveChurchAction(data.church.id, { confirmation });
                    if (!result.ok) {
                        toast.error(result.error);
                        return false;
                    }
                    toast.success(t("left"));
                    router.replace("/settings/churches");
                    router.refresh();
                    return true;
                }}
            />
        </div>
    );
}
