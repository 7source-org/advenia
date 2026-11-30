"use client";
import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PrivacyNoticeView } from "@/components/privacy-notice-view";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";
import type { ConsentManagement } from "@/features/privacy/schemas";
import { removeManagedDataAction, revokeManagedConsentAction } from "./actions";
export function ManagementCard({ token, data }: { token: string; data: ConsentManagement }) {
    const t = useTranslations("ConsentManagement");
    const consent = useTranslations("Consent");
    const [confirmation, setConfirmation] = useState("");
    const [dialog, setDialog] = useState<"revoke" | "remove" | null>(null);
    const [done, setDone] = useState<"revoked" | "removed" | null>(null);
    const submit = async () => {
        const result =
            dialog === "remove" ? await removeManagedDataAction(token, { confirmation }) : await revokeManagedConsentAction(token);
        if (!result.ok) {
            toast.error(result.error);
            return;
        }
        setDone(dialog === "remove" ? "removed" : "revoked");
    };
    return (
        <article className="privacy-management flex w-full flex-col gap-6 rounded-xl border bg-card p-6 text-card-foreground">
            <h1 className="type-title">{t("title")}</h1>
            {done ? (
                <p role="status">{t(done)}</p>
            ) : (
                <>
                    <p>{t("description", { name: data.person.name, church: data.notice.church.name })}</p>
                    <p>{consent(`states.${data.consent.state}`)}</p>
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold">{t("consentedNotice")}</h2>
                        <PrivacyNoticeView notice={data.consentedNotice} />
                    </section>
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold">{t("currentNotice")}</h2>
                        <PrivacyNoticeView notice={data.notice} />
                    </section>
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
                    <Field>
                        <FieldLabel htmlFor="church-confirmation">{t("confirmation", { church: data.notice.church.name })}</FieldLabel>
                        <Input id="church-confirmation" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
                    </Field>
                    <Button
                        variant="destructive"
                        disabled={confirmation.trim() !== data.notice.church.name.trim()}
                        onClick={() => setDialog("remove")}>
                        {t("remove")}
                    </Button>
                    <ConfirmDialog
                        open={dialog !== null}
                        onOpenChange={(open) => !open && setDialog(null)}
                        title={t(dialog === "remove" ? "remove" : "revoke")}
                        description={t(dialog === "remove" ? "removeExplanation" : "revokeExplanation")}
                        destructive
                        onConfirm={submit}
                    />
                </>
            )}
        </article>
    );
}
