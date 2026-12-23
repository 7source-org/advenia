"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import QRCode from "react-qr-code";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { authClient, isLostRequest } from "@/lib/auth/client";

// Two-factor authentication is Better Auth's own API (/api/auth/two-factor/*), called directly like sign-in and
// change password. Every change asks for the password again.

type Step =
    | { name: "idle" }
    | { name: "password"; purpose: "enable" | "disable" | "backup-codes" }
    | { name: "scan"; totpURI: string; backupCodes: string[] }
    | { name: "backup-codes"; backupCodes: string[] };

/** The key to type by hand when the QR code can't be scanned */
const secretOf = (totpURI: string) => new URL(totpURI).searchParams.get("secret") ?? "";

export function TwoFactorCard({ enabled }: { enabled: boolean }) {
    const t = useTranslations("Settings");
    const tErrors = useTranslations("Errors");
    const router = useRouter();
    const [step, setStep] = useState<Step>({ name: "idle" });
    const [password, setPassword] = useState("");
    const [code, setCode] = useState("");
    const [pending, setPending] = useState(false);

    const close = () => {
        setStep({ name: "idle" });
        setPassword("");
        setCode("");
    };

    async function submitPassword(event: FormEvent) {
        event.preventDefault();
        if (step.name !== "password") return;
        setPending(true);
        const result =
            step.purpose === "enable"
                ? await authClient.twoFactor.enable({ password })
                : step.purpose === "disable"
                  ? await authClient.twoFactor.disable({ password })
                  : await authClient.twoFactor.generateBackupCodes({ password });
        setPending(false);
        if (result.error && isLostRequest(result.error)) return void toast.error(tErrors("noConnection"));
        setPassword("");
        if (result.error) return void toast.error(result.error.status === 400 ? t("wrongPassword") : result.error.message);

        if (step.purpose === "disable") {
            toast.success(t("twoFactorDisabled"));
            close();
            return router.refresh();
        }
        const data = result.data as { totpURI?: string; backupCodes: string[] };
        setStep(
            data.totpURI
                ? { name: "scan", totpURI: data.totpURI, backupCodes: data.backupCodes }
                : { name: "backup-codes", backupCodes: data.backupCodes },
        );
    }

    // Enabling only completes after a first valid code: proof that the app was set up correctly
    async function confirmCode(event: FormEvent) {
        event.preventDefault();
        if (step.name !== "scan") return;
        setPending(true);
        const { error } = await authClient.twoFactor.verifyTotp({ code: code.trim() });
        setPending(false);
        if (error) return void toast.error(isLostRequest(error) ? tErrors("noConnection") : t("twoFactorInvalidCode"));
        toast.success(t("twoFactorEnabled"));
        setCode("");
        setStep({ name: "backup-codes", backupCodes: step.backupCodes });
        router.refresh();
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
                        <Button variant="outline" onClick={() => setStep({ name: "password", purpose: "backup-codes" })}>
                            {t("newBackupCodes")}
                        </Button>
                        <Button variant="outline" onClick={() => setStep({ name: "password", purpose: "disable" })}>
                            {t("disableTwoFactor")}
                        </Button>
                    </>
                ) : (
                    <Button onClick={() => setStep({ name: "password", purpose: "enable" })}>{t("enableTwoFactor")}</Button>
                )}
            </CardContent>

            <Dialog open={step.name !== "idle"} onOpenChange={(open) => !open && !pending && close()}>
                <DialogContent>
                    {step.name === "password" && (
                        <form method="post" onSubmit={submitPassword} className="grid gap-4">
                            <DialogHeader>
                                <DialogTitle>{t("confirmPasswordTitle")}</DialogTitle>
                                <DialogDescription>{t("confirmPasswordDescription")}</DialogDescription>
                            </DialogHeader>
                            <Field>
                                <FieldLabel htmlFor="two-factor-password">{t("currentPassword")}</FieldLabel>
                                <Input
                                    id="two-factor-password"
                                    type="password"
                                    autoComplete="current-password"
                                    value={password}
                                    onChange={(event) => setPassword(event.target.value)}
                                    autoFocus
                                    required
                                />
                            </Field>
                            <DialogFooter>
                                <Button type="submit" disabled={pending || !password}>
                                    {pending ? t("saving") : t("proceed")}
                                </Button>
                            </DialogFooter>
                        </form>
                    )}

                    {step.name === "scan" && (
                        <form method="post" onSubmit={confirmCode} className="grid gap-4">
                            <DialogHeader>
                                <DialogTitle>{t("scanTitle")}</DialogTitle>
                                <DialogDescription>{t("scanDescription")}</DialogDescription>
                            </DialogHeader>
                            {/* Scanners need dark modules on a light quiet zone, also in dark mode: a fixed white is intentional */}
                            {/* eslint-disable-next-line no-restricted-syntax -- QR codes need a white background to scan */}
                            <div className="mx-auto rounded-md bg-white p-3">
                                <QRCode value={step.totpURI} size={176} aria-label={t("qrCodeLabel")} />
                            </div>
                            <FieldGroup>
                                <Field>
                                    <FieldLabel htmlFor="two-factor-secret">{t("manualKey")}</FieldLabel>
                                    <Input id="two-factor-secret" readOnly value={secretOf(step.totpURI)} className="font-mono" />
                                </Field>
                                <Field>
                                    <FieldLabel htmlFor="two-factor-code">{t("twoFactorCode")}</FieldLabel>
                                    <Input
                                        id="two-factor-code"
                                        inputMode="numeric"
                                        autoComplete="one-time-code"
                                        value={code}
                                        onChange={(event) => setCode(event.target.value)}
                                        required
                                    />
                                    <FieldDescription>{t("twoFactorCodeHint")}</FieldDescription>
                                </Field>
                            </FieldGroup>
                            <DialogFooter>
                                <Button type="submit" disabled={pending || !code.trim()}>
                                    {pending ? t("saving") : t("activate")}
                                </Button>
                            </DialogFooter>
                        </form>
                    )}

                    {step.name === "backup-codes" && (
                        <>
                            <DialogHeader>
                                <DialogTitle>{t("backupCodesTitle")}</DialogTitle>
                                <DialogDescription>{t("backupCodesDescription")}</DialogDescription>
                            </DialogHeader>
                            <ul
                                aria-label={t("backupCodesTitle")}
                                className="grid grid-cols-2 gap-2 rounded-md border p-3 font-mono text-sm">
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
                                <Button onClick={close}>{t("done")}</Button>
                            </DialogFooter>
                        </>
                    )}
                </DialogContent>
            </Dialog>
        </Card>
    );
}
