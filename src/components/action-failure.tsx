"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { ReactNode } from "react";
import { PendingButton } from "@/components/pending-button";
import { Button, buttonVariants } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";

/** A refused `ActionResult`, or a `ConfirmResult`; without an `error` there is nothing to show */
type Failure = { error?: string; code?: string };

/** The way to the version someone else saved: `load` asks before discarding what was typed */
export type CurrentVersion = { load: () => void; loading: boolean };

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

type ActionFailureProps = {
    failure?: Failure;
    /** For a form that edits a record: how it takes the version someone else saved first */
    current?: CurrentVersion;
    /** More ways out of a version refusal, before "Load the current version" */
    children?: ReactNode;
};

/**
 * A refusal in its place, a dialog or a form: its text as an alert, with the remedy. Given `current`, the refusal of a record that
 * someone else changed meanwhile says that the text is still there and offers their version.
 */
export function ActionFailure({ failure, current, children }: ActionFailureProps) {
    if (!failure?.error) return null;
    if (current && failure.code === "STALE_RESOURCE") return <StaleFailure current={current}>{children}</StaleFailure>;
    return (
        <FieldError className="flex flex-wrap items-center gap-2">
            <span>{failure.error}</span>
            <FailureRemedy code={failure.code} />
        </FieldError>
    );
}

function StaleFailure({ current, children }: { current: CurrentVersion; children?: ReactNode }) {
    const t = useTranslations("UnsavedChanges");
    return (
        <FieldError className="flex flex-col gap-2">
            <p>{t("changedByOther")}</p>
            <div className="flex flex-wrap gap-2">
                {children}
                <PendingButton type="button" size="sm" variant="outline" pending={current.loading} onClick={current.load}>
                    {t("loadCurrent")}
                </PendingButton>
            </div>
        </FieldError>
    );
}

/** A refusal in a toast, with the remedy. */
export function toastFailure({ error, code }: Failure) {
    if (code && REMEDIES.includes(code)) toast.error(error, { action: <FailureRemedy code={code} />, duration: REMEDY_TOAST_MS });
    else toast.error(error);
}
