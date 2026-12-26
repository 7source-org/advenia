"use client";

import { useState, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ActionFailure, toastFailure } from "@/components/action-failure";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { Church } from "@/features/churches/schemas";
import type { ConsentRecipients, ConsentRequestScope, DataProtectionContact } from "@/features/privacy/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { useServerAction } from "@/hooks/use-server-action";
import { failureOf } from "@/lib/form-refusal";
import { type ContactFormProps, DataProtectionContactForm } from "../data-protection-contact-form";
import { previewConsentRecipientsAction, requestConsentInBulkAction, updateRequireConsentAction } from "./actions";
import { RetentionSetting } from "./retention-setting";

type ContactCardProps = Omit<ContactFormProps, "initial" | "idPrefix" | "onSaved" | "secondaryAction"> & {
    contact: DataProtectionContact | null;
    requireConsent: boolean;
    retentionMonths: Church["retentionMonths"];
};

/** The Church settings' Privacy section: retention, consent and the Data protection contact. */
export function ChurchPrivacySettings({ contact, requireConsent, retentionMonths, ...props }: ContactCardProps) {
    const t = useTranslations("Privacy");

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("settingsTitle")}</CardTitle>
                <CardDescription>{t("settingsDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
                <RetentionSetting churchId={props.churchId} version={props.version} initial={retentionMonths} />
                <AllConsentRequests churchId={props.churchId} requireConsent={requireConsent} />
                <RequireConsentSetting churchId={props.churchId} version={props.version} initial={requireConsent} />
                <div className="flex flex-col gap-1">
                    <p className="font-medium">{t("contactTitle")}</p>
                    <p className="text-muted-foreground text-sm">{t("contactDescription")}</p>
                </div>
                <DataProtectionContactForm {...props} initial={contact} idPrefix="privacy-contact" />
            </CardContent>
        </Card>
    );
}

function RequireConsentSetting({ churchId, version, initial }: { churchId: string; version: string; initial: boolean }) {
    const t = useTranslations("Consent");
    const common = useTranslations("Common");
    const call = useServerAction();
    const form = useForm<{ requireConsent: boolean }>({ defaultValues: { requireConsent: initial } });
    const page = usePageForm(form, { id: churchId, values: { requireConsent: initial }, version }, { focus: "requireConsent" });

    async function submit({ requireConsent }: { requireConsent: boolean }) {
        if (!form.formState.isDirty) {
            toast.success(common("unchanged"));
            return;
        }
        const result = await page.save(
            (version) => call(updateRequireConsentAction, churchId, requireConsent, version),
            ({ requireConsent, version }) => ({ values: { requireConsent }, version }),
        );
        if (result.ok) toast.success(t("saved"));
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(submit)} noValidate className="flex flex-col items-start gap-3 border-b pb-4">
            <Controller
                name="requireConsent"
                control={form.control}
                render={({ field }) => (
                    <div className="flex items-center gap-2">
                        <Checkbox
                            id="require-consent"
                            aria-labelledby="require-consent-label"
                            ref={field.ref}
                            checked={field.value}
                            onCheckedChange={(checked) => field.onChange(checked === true)}
                        />
                        <Label id="require-consent-label" htmlFor="require-consent">
                            {t("require")}
                        </Label>
                    </div>
                )}
            />
            <p className="text-sm text-muted-foreground">{t("requireDescription")}</p>
            <ActionFailure failure={failureOf(form)} current={page.current} />
            <PendingButton type="submit" variant="outline" pending={form.formState.isSubmitting} pendingLabel={common("saving")}>
                {t("save")}
            </PendingButton>
            {page.question}
        </form>
    );
}

/**
 * The Church's two bulk requests: to whoever has no request that works, while it requires Consent, and again only to
 * those asked before, who wait for a link that works either way. Each asks first, saying how many people it messages,
 * and reaches exactly those: when they changed meanwhile, nothing is sent and it asks again with the new number.
 */
function AllConsentRequests({ churchId, requireConsent }: { churchId: string; requireConsent: boolean }) {
    const t = useTranslations("Consent");
    const call = useServerAction();
    const confirm = useConfirmDialog();
    const [asked, setAsked] = useState<ConsentRecipients & { scope: ConsentRequestScope }>({ scope: "all", count: 0, digest: "" });
    const [pending, start] = useTransition();

    /** Reads who would be messaged now, and asks about them unless there is nobody, told by a toast. */
    const prepare = async (scope: ConsentRequestScope) => {
        const result = await call(previewConsentRecipientsAction, churchId, scope);
        if (!result.ok) return result;
        if (result.data.count === 0) toast.success(t("allQueued", { count: 0 }));
        else setAsked({ scope, ...result.data });
        confirm.onOpenChange(result.data.count > 0);
        return result;
    };
    const ask = (scope: ConsentRequestScope) =>
        start(async () => {
            const result = await prepare(scope);
            if (!result.ok) toastFailure(result);
        });
    const send = async () => {
        const result = await call(requestConsentInBulkAction, churchId, asked.scope, asked.digest);
        if (result.ok) toast.success(t("allQueued", { count: result.data.count }));
        if (result.ok || result.code !== "STALE_RESOURCE") return result;
        const now = await prepare(asked.scope);
        return now.ok ? { ok: false as const, error: t("recipientsChanged") } : now;
    };

    return (
        <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
                {requireConsent && (
                    <Button variant="outline" disabled={pending} onClick={() => ask("all")}>
                        {t("sendAll")}
                    </Button>
                )}
                <Button variant="outline" disabled={pending} aria-describedby="resend-pending-hint" onClick={() => ask("resend")}>
                    {t("resendPending")}
                </Button>
            </div>
            <p id="resend-pending-hint" className="text-sm text-muted-foreground">
                {t("resendPendingHint")}
            </p>
            <ConfirmDialog
                open={confirm.open}
                onOpenChange={confirm.onOpenChange}
                title={t(asked.scope === "all" ? "sendAllTitle" : "resendPendingTitle", { count: asked.count })}
                description={t("bulkDescription")}
                confirmLabel={t("bulkConfirm")}
                onConfirm={send}
            />
        </div>
    );
}
