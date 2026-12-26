"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useRef, useState, useTransition } from "react";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { appCode } from "@/lib/auth/app-code";
import { authClient } from "@/lib/auth/client";
import { withCallbackUrl } from "@/lib/auth/redirect";
import { AccessCard } from "../../access-card";
import { AccessInput, useHydrated } from "../../access-input";
import { useCallbackUrl } from "../../use-callback-url";

/** The refusals that end the sign-in, by code: a wrong code answers 401 too, and may be typed again. */
const ENDED = ["INVALID_TWO_FACTOR_COOKIE", "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE"];

/** The refusals about the code itself, said beside its field */
const WRONG_CODE = ["INVALID_CODE", "INVALID_BACKUP_CODE", "CODE_REQUIRED"];

/** Apps show a code in groups ("123 456"). A backup code mixes upper and lower case, which a phone would change. */
const INPUT = {
    app: { autoComplete: "one-time-code", inputMode: "numeric" },
    backup: { autoComplete: "off", autoCapitalize: "none", autoCorrect: "off", spellCheck: false },
} as const;

export function TwoFactorForm() {
    const t = useTranslations("TwoFactor");
    const authRefusal = useAuthRefusal();
    const router = useRouter();
    const callbackUrl = useCallbackUrl();
    const [kind, setKind] = useState<keyof typeof INPUT>("app");
    const [code, setCode] = useState("");
    const [trustDevice, setTrustDevice] = useState(false);
    const [failure, setFailure] = useState<{ error: string; code?: string }>();
    const wrongCode = failure?.code && WRONG_CODE.includes(failure.code) ? failure.error : undefined;
    const input = useRef<HTMLInputElement>(null);
    // Pending until the next page arrives
    const [pending, start] = useTransition();
    const hydrated = useHydrated();

    function refuse(refusal: { error: string; code?: string }) {
        setFailure(refusal);
        if (refusal.code && WRONG_CODE.includes(refusal.code)) input.current?.focus();
    }

    function onSubmit(event: FormEvent) {
        event.preventDefault();
        setFailure(undefined);
        if (!code.trim()) return refuse({ error: t("codeRequired"), code: "CODE_REQUIRED" });
        start(verify);
    }

    async function verify() {
        const { error } =
            kind === "backup"
                ? await authClient.twoFactor.verifyBackupCode({ code: code.trim(), trustDevice })
                : await authClient.twoFactor.verifyTotp({ code: appCode(code), trustDevice });
        if (error) {
            // The first step expired (10 minutes) or was used up by wrong codes: start over, on a page that says why
            if (error.code && ENDED.includes(error.code)) {
                return router.replace(withCallbackUrl("/sign-in", callbackUrl, { error: error.code }));
            }
            return refuse(authRefusal(error));
        }
        router.replace(callbackUrl);
        router.refresh();
    }

    return (
        <AccessCard title={t("title")} description={kind === "backup" ? t("backupDescription") : t("description")}>
            <form method="post" onSubmit={onSubmit} noValidate>
                <FieldGroup>
                    <Field data-invalid={!!wrongCode}>
                        <FieldLabel htmlFor="code">{kind === "backup" ? t("backupCode") : t("code")}</FieldLabel>
                        <AccessInput
                            {...INPUT[kind]}
                            // A new field for each kind of code, so that changing between them puts the focus on it
                            key={kind}
                            ref={input}
                            id="code"
                            name="code"
                            value={code}
                            onValueChange={(typed) => {
                                setCode(typed);
                                if (wrongCode) setFailure(undefined);
                            }}
                            // eslint-disable-next-line advenia/no-autofocus -- the code is all this page asks for, and whoever arrives has just pressed "Sign in"
                            autoFocus
                            aria-invalid={!!wrongCode}
                        />
                        {wrongCode && <FieldError>{wrongCode}</FieldError>}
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
                    {!wrongCode && <ActionFailure failure={failure} />}
                    <Field>
                        <PendingButton
                            type="submit"
                            pending={pending}
                            pendingLabel={t("verifying")}
                            disabled={!hydrated}
                            className={!hydrated ? "disabled:opacity-100" : undefined}>
                            {t("verify")}
                        </PendingButton>
                        <Button
                            type="button"
                            variant="link"
                            disabled={pending}
                            onClick={() => {
                                setKind(kind === "app" ? "backup" : "app");
                                setCode("");
                                setFailure(undefined);
                            }}>
                            {kind === "backup" ? t("useApp") : t("useBackupCode")}
                        </Button>
                        <FieldDescription className="text-center">
                            <Link href={withCallbackUrl("/sign-in", callbackUrl)}>{t("backToSignIn")}</Link>
                        </FieldDescription>
                    </Field>
                </FieldGroup>
            </form>
        </AccessCard>
    );
}
