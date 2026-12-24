"use client";

import type { Church } from "@/features/churches/schemas";
import { RetentionSetting } from "./retention-setting";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ConfirmDialog, useConfirmDialog } from "@/components/confirm-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { previewConsentRecipientsAction, requestConsentInBulkAction, updateRequireConsentAction } from "./actions";
import { useTranslations } from "next-intl";
import { toastFailure } from "@/components/action-failure";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { ConsentRecipients, ConsentRequestScope, DataProtectionContact } from "@/features/privacy/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { formatPhone } from "@/lib/phone";
import { type ContactFormProps, DataProtectionContactForm } from "../data-protection-contact-form";

type ContactCardProps = Omit<ContactFormProps, "initial" | "idPrefix" | "onSaved" | "secondaryAction"> & {
    contact: DataProtectionContact | null;
    /** false: shown read-only (an Instance administrator who isn't one of the Church's administrators) */
    canEdit: boolean;
    requireConsent: boolean;
    retentionMonths: Church["retentionMonths"];
};

/** The Church settings' Privacy section: the Data protection contact. */
export function ChurchPrivacySettings({ contact, canEdit, requireConsent, retentionMonths, ...props }: ContactCardProps) {
    const t = useTranslations("Privacy");

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("settingsTitle")}</CardTitle>
                <CardDescription>{t("settingsDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
                <RetentionSetting churchId={props.churchId} version={props.version} initial={retentionMonths} canEdit={canEdit} />
                {canEdit && <AllConsentRequests churchId={props.churchId} requireConsent={requireConsent} />}
                <RequireConsentSetting churchId={props.churchId} version={props.version} initial={requireConsent} canEdit={canEdit} />
                <div className="flex flex-col gap-1">
                    <p className="font-medium">{t("contactTitle")}</p>
                    <p className="text-muted-foreground text-sm">{t("contactDescription")}</p>
                </div>
                {canEdit ? (
                    <DataProtectionContactForm {...props} initial={contact} idPrefix="privacy-contact" />
                ) : (
                    <ContactSummary contact={contact} country={props.country} />
                )}
            </CardContent>
        </Card>
    );
}

function ContactSummary({ contact, country }: { contact: DataProtectionContact | null; country: string }) {
    const t = useTranslations("Privacy");
    if (!contact) return <p className="text-muted-foreground text-sm">{t("contactNotSet")}</p>;
    const rows = [
        [t("contactName"), contact.name],
        [t("contactEmail"), contact.email],
        ...(contact.phone ? [[t("contactPhone"), formatPhone(contact.phone, country)]] : []),
    ];
    return (
        <dl className="grid gap-4 sm:grid-cols-[auto_1fr] sm:gap-x-6">
            {rows.map(([term, value]) => (
                <div key={term} className="contents">
                    <dt className="text-muted-foreground text-sm">{term}</dt>
                    <dd className="text-sm font-medium break-all">{value}</dd>
                </div>
            ))}
        </dl>
    );
}

function RequireConsentSetting({
    churchId,
    version,
    initial,
    canEdit,
}: {
    churchId: string;
    version: string;
    initial: boolean;
    canEdit: boolean;
}) {
    const t = useTranslations("Consent");
    const call = useServerAction();
    const router = useRouter();
    const [value, setValue] = useState(initial);
    const [seen, setSeen] = useState(version);
    const [pending, start] = useTransition();
    // Saved at once, it has nothing unsaved to keep: it shows what the page last read
    if (seen !== version) {
        setSeen(version);
        setValue(initial);
    }
    return (
        <div className="flex flex-col gap-2 border-b pb-4">
            <div className="flex items-center gap-2">
                <Checkbox
                    id="require-consent"
                    aria-labelledby="require-consent-label"
                    checked={value}
                    disabled={!canEdit || pending}
                    onCheckedChange={(checked) =>
                        start(async () => {
                            const result = await call(updateRequireConsentAction, churchId, checked === true, version);
                            if (!result.ok) toastFailure(result);
                            else {
                                setValue(checked === true);
                                toast.success(t("saved"));
                                router.refresh();
                            }
                        })
                    }
                />
                <Label id="require-consent-label" htmlFor="require-consent">
                    {t("require")}
                </Label>
            </div>
            <p className="text-sm text-muted-foreground">{t("requireDescription")}</p>
        </div>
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
