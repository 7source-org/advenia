"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";

/** A refused `ActionResult`, or a `ConfirmResult`; without an `error` there is nothing to show */
type Failure = { error?: string; code?: string };

/** The failures that trying again does not solve: a page older than the server, and an expired session */
const REMEDIES = ["APP_UPDATED", "UNAUTHORIZED"];

/** Long enough to read the text and reach the button */
const REMEDY_TOAST_MS = 20_000;

/** The way out of a failure, when there is one. Signing in opens another tab: what was typed stays in this one. */
function FailureRemedy({ code }: { code?: string }) {
    const t = useTranslations("Errors");
    if (code === "APP_UPDATED") {
        return (
            <Button type="button" size="sm" variant="outline" onClick={() => window.location.reload()}>
                {t("reload")}
            </Button>
        );
    }
    if (code === "UNAUTHORIZED") {
        return (
            <a href="/sign-in" target="_blank" rel="noopener" className={buttonVariants({ size: "sm", variant: "outline" })}>
                {t("signInAgain")}
            </a>
        );
    }
    return null;
}

/** A refusal in its place, a dialog or a form: its text as an alert, with the remedy. */
export function ActionFailure({ failure }: { failure?: Failure }) {
    if (!failure?.error) return null;
    return (
        <FieldError className="flex flex-wrap items-center gap-2">
            <span>{failure.error}</span>
            <FailureRemedy code={failure.code} />
        </FieldError>
    );
}

/** A refusal in a toast, with the remedy. */
export function toastFailure({ error, code }: Failure) {
    if (code && REMEDIES.includes(code)) toast.error(error, { action: <FailureRemedy code={code} />, duration: REMEDY_TOAST_MS });
    else toast.error(error);
}
