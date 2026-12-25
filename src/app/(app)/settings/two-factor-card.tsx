"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { FormDialog, FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { OnDemand, preloadOnApproach } from "@/components/on-demand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { appCode } from "@/lib/auth/app-code";
import { authClient } from "@/lib/auth/client";
import { applyRefusal, failureOf } from "@/lib/form-refusal";

// Two-factor authentication is Better Auth's own API (/api/auth/two-factor/*), called directly like sign-in and
// change password. Every change asks for the password again.

type Purpose = "enable" | "disable" | "backup-codes";

type Step =
    { name: "password" } | { name: "scan"; totpURI: string; backupCodes: string[] } | { name: "backup-codes"; backupCodes: string[] };

const loadQrCode = () => import("react-qr-code");

/** The key to type by hand when the QR code can't be scanned */
const secretOf = (totpURI: string) => new URL(totpURI).searchParams.get("secret") ?? "";

export function TwoFactorCard({ enabled }: { enabled: boolean }) {
    const t = useTranslations("Settings");
    const [open, setOpen] = useState(false);
    /** Kept while the dialog closes */
    const [purpose, setPurpose] = useState<Purpose>("enable");
    function start(next: Purpose) {
        setPurpose(next);
        setOpen(true);
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    {t("twoFactorTitle")}
                    <Badge variant={enabled ? "default" : "outline"}>{enabled ? t("twoFactorOn") : t("twoFactorOff")}</Badge>
                </CardTitle>
                <CardDescription>{t("twoFactorDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
                {enabled ? (
                    <>
                        <Button variant="outline" onClick={() => start("backup-codes")}>
                            {t("newBackupCodes")}
                        </Button>
                        <Button variant="outline" onClick={() => start("disable")}>
                            {t("disableTwoFactor")}
                        </Button>
                    </>
                ) : (
                    <Button {...preloadOnApproach(loadQrCode)} onClick={() => start("enable")}>
                        {t("enableTwoFactor")}
                    </Button>
                )}
            </CardContent>
            <FormDialog open={open} onOpenChange={setOpen}>
                <TwoFactorSteps purpose={purpose} onClose={() => setOpen(false)} />
            </FormDialog>
        </Card>
    );
}

/** The password, then what the purpose asks for: each opening starts again. */
function TwoFactorSteps({ purpose, onClose }: { purpose: Purpose; onClose: () => void }) {
    const t = useTranslations("Settings");
    const router = useRouter();
    const [step, setStep] = useState<Step>({ name: "password" });

    function accepted(data: { totpURI?: string; backupCodes?: string[] }) {
        if (purpose === "disable") {
            toast.success(t("twoFactorDisabled"));
            onClose();
            return router.refresh();
        }
        const backupCodes = data.backupCodes ?? [];
        setStep(data.totpURI ? { name: "scan", totpURI: data.totpURI, backupCodes } : { name: "backup-codes", backupCodes });
    }

    if (step.name === "password") return <PasswordStep purpose={purpose} onAccepted={accepted} />;
    if (step.name === "scan") {
        return (
            <CodeStep
                totpURI={step.totpURI}
                onAccepted={() => {
                    toast.success(t("twoFactorEnabled"));
                    setStep({ name: "backup-codes", backupCodes: step.backupCodes });
                    router.refresh();
                }}
            />
        );
    }
    return (
        <>
            <DialogHeader>
                <DialogTitle>{t("backupCodesTitle")}</DialogTitle>
                <DialogDescription>{t("backupCodesDescription")}</DialogDescription>
            </DialogHeader>
            <ul aria-label={t("backupCodesTitle")} className="grid grid-cols-2 gap-2 rounded-md border p-3 font-mono text-sm">
                {step.backupCodes.map((backupCode) => (
                    <li key={backupCode}>{backupCode}</li>
                ))}
            </ul>
            <DialogFooter>
                <Button
                    variant="outline"
                    onClick={async () => {
                        await navigator.clipboard.writeText(step.backupCodes.join("\n"));
                        toast.success(t("copied"));
                    }}>
                    {t("copy")}
                </Button>
                <DialogClose render={<Button />}>{t("done")}</DialogClose>
            </DialogFooter>
        </>
    );
}

type StepProps<Answer> = { onAccepted: (answer: Answer) => void };

/** The password, asked again before every change; it stays typed after a refusal. */
function PasswordStep({ purpose, onAccepted }: StepProps<{ totpURI?: string; backupCodes?: string[] }> & { purpose: Purpose }) {
    const t = useTranslations("Settings");
    const tValidation = useTranslations("Validation");
    const authRefusal = useAuthRefusal();
    const schema = useMemo(() => z.object({ password: z.string().min(1, tValidation("passwordRequired")) }), [tValidation]);
    const form = useForm({ resolver: zodResolver(schema), defaultValues: { password: "" } });
    useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });

    async function submit(input: { password: string }) {
        const { data, error } =
            purpose === "enable"
                ? await authClient.twoFactor.enable(input)
                : purpose === "disable"
                  ? await authClient.twoFactor.disable(input)
                  : await authClient.twoFactor.generateBackupCodes(input);
        if (error) return applyRefusal(form, authRefusal(error), { INVALID_PASSWORD: "password" });
        // Better Auth's type is the union of what the three calls answer
        onAccepted(data as { totpURI?: string; backupCodes?: string[] });
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
            <DialogHeader>
                <DialogTitle>{t("confirmPasswordTitle")}</DialogTitle>
                <DialogDescription>{t("confirmPasswordDescription")}</DialogDescription>
            </DialogHeader>
            <Controller
                name="password"
                control={form.control}
                render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                        <FieldLabel htmlFor="two-factor-password">{t("currentPassword")}</FieldLabel>
                        <Input
                            {...field}
                            id="two-factor-password"
                            type="password"
                            autoComplete="current-password"
                            autoFocus
                            aria-invalid={fieldState.invalid}
                        />
                        {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    </Field>
                )}
            />
            <FormDialogFooter submitLabel={t("proceed")} failure={failureOf(form)} />
        </form>
    );
}

/** Enabling only completes after a first valid code: proof that the app was set up correctly. */
function CodeStep({ totpURI, onAccepted }: StepProps<void> & { totpURI: string }) {
    const t = useTranslations("Settings");
    const tValidation = useTranslations("Validation");
    const authRefusal = useAuthRefusal();
    const schema = useMemo(() => z.object({ code: z.string().trim().min(1, tValidation("required")) }), [tValidation]);
    const form = useForm({ resolver: zodResolver(schema), defaultValues: { code: "" } });
    useDialogForm({ dirty: form.formState.isDirty, saving: form.formState.isSubmitting });

    async function submit(input: { code: string }) {
        const { error } = await authClient.twoFactor.verifyTotp({ code: appCode(input.code) });
        if (error) return applyRefusal(form, authRefusal(error), { INVALID_CODE: "code" });
        onAccepted();
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
            <DialogHeader>
                <DialogTitle>{t("scanTitle")}</DialogTitle>
                <DialogDescription>{t("scanDescription")}</DialogDescription>
            </DialogHeader>
            <OnDemand load={loadQrCode} fallback={<Skeleton className="mx-auto size-50 rounded-md" />}>
                {({ default: QRCode }) => (
                    // Scanners need dark modules on a light quiet zone, also in dark mode: a fixed white is intentional
                    // eslint-disable-next-line no-restricted-syntax -- QR codes need a white background to scan
                    <div className="mx-auto w-fit rounded-md bg-white p-3">
                        <QRCode value={totpURI} size={176} aria-label={t("qrCodeLabel")} />
                    </div>
                )}
            </OnDemand>
            <FieldGroup>
                <Field>
                    <FieldLabel htmlFor="two-factor-secret">{t("manualKey")}</FieldLabel>
                    <Input id="two-factor-secret" readOnly value={secretOf(totpURI)} className="font-mono" />
                </Field>
                <Controller
                    name="code"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor="two-factor-code">{t("twoFactorCode")}</FieldLabel>
                            <Input
                                {...field}
                                id="two-factor-code"
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                aria-invalid={fieldState.invalid}
                            />
                            <FieldDescription>{t("twoFactorCodeHint")}</FieldDescription>
                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </Field>
                    )}
                />
            </FieldGroup>
            <FormDialogFooter submitLabel={t("activate")} failure={failureOf(form)} />
        </form>
    );
}
