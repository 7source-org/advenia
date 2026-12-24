"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { toastFailure } from "@/components/action-failure";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { authClient } from "@/lib/auth/client";
import { safeCallbackUrl } from "@/lib/auth/redirect";

/** The refusals that end the sign-in, by code: a wrong code answers 401 too, and may be typed again. */
const ENDED = ["INVALID_TWO_FACTOR_COOKIE", "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE"];

export function TwoFactorForm() {
    const t = useTranslations("TwoFactor");
    const authRefusal = useAuthRefusal();
    const router = useRouter();
    const searchParams = useSearchParams();
    const [useBackupCode, setUseBackupCode] = useState(false);
    const [code, setCode] = useState("");
    const [trustDevice, setTrustDevice] = useState(false);
    const [pending, setPending] = useState(false);

    async function onSubmit(event: FormEvent) {
        event.preventDefault();
        setPending(true);
        const body = { code: code.trim(), trustDevice };
        const { error } = useBackupCode ? await authClient.twoFactor.verifyBackupCode(body) : await authClient.twoFactor.verifyTotp(body);
        setPending(false);
        if (error) {
            toastFailure(authRefusal(error));
            // The first step expired (10 minutes) or was used up by wrong codes: start over
            if (error.code && ENDED.includes(error.code)) router.replace("/sign-in");
            return;
        }
        router.replace(safeCallbackUrl(searchParams.get("callbackUrl")));
        router.refresh();
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t("title")}</CardTitle>
                <CardDescription>{useBackupCode ? t("backupDescription") : t("description")}</CardDescription>
            </CardHeader>
            <CardContent>
                <form method="post" onSubmit={onSubmit}>
                    <FieldGroup>
                        <Field>
                            <FieldLabel htmlFor="code">{useBackupCode ? t("backupCode") : t("code")}</FieldLabel>
                            <Input
                                id="code"
                                value={code}
                                onChange={(event) => setCode(event.target.value)}
                                autoComplete="one-time-code"
                                inputMode={useBackupCode ? "text" : "numeric"}
                                autoFocus
                                required
                            />
                        </Field>
                        <Field orientation="horizontal">
                            {/* Base UI renders the checkbox as a span: <label for> can't name it, aria-labelledby does */}
                            <Checkbox
                                id="trust-device"
                                aria-labelledby="trust-device-label"
                                checked={trustDevice}
                                onCheckedChange={setTrustDevice}
                            />
                            <FieldLabel id="trust-device-label" htmlFor="trust-device" className="font-normal">
                                {t("trustDevice")}
                            </FieldLabel>
                        </Field>
                        <Field>
                            <Button type="submit" disabled={pending || !code.trim()}>
                                {pending ? t("verifying") : t("verify")}
                            </Button>
                            <Button
                                type="button"
                                variant="link"
                                onClick={() => {
                                    setUseBackupCode(!useBackupCode);
                                    setCode("");
                                }}>
                                {useBackupCode ? t("useApp") : t("useBackupCode")}
                            </Button>
                            <FieldDescription className="text-center">
                                <Link href="/sign-in">{t("backToSignIn")}</Link>
                            </FieldDescription>
                        </Field>
                    </FieldGroup>
                </form>
            </CardContent>
        </Card>
    );
}
