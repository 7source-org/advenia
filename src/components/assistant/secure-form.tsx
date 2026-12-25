"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { ExportPasswordField } from "@/components/export-password-field";
import { FormDialog, useDialogForm } from "@/components/form-dialog";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { exportPasswordFormSchema } from "@/features/church-transfer/schemas";
import { useFocusWhenGone } from "@/hooks/use-focus-when-gone";
import type { Confirmation } from "./chat-api";
import type { ChatConfirmations } from "./use-confirmations";

/**
 * The secure form of an authenticated confirmation: in Advenia, outside the conversation, its secrets never in chat. It is
 * shown only while the confirmation is pending: decided or changed, here or elsewhere, the card behind says what happened.
 * Its code arrives when it is asked for (`assistant-confirmation.tsx`): few people ever open it.
 */
export function SecureForm({
    opener,
    onClose,
    next,
    ...props
}: Omit<SecretFieldsProps, "form"> & {
    opener: React.RefObject<HTMLButtonElement | null>;
    onClose: () => void;
    /** What takes the focus when the form goes away with its button */
    next: () => HTMLElement | null | undefined;
}) {
    // Out here, not beside the form: on leaving, the dialog takes its content off the page before the form's own clean-up runs
    const form = React.useRef<HTMLFormElement>(null);
    useFocusWhenGone(form, next);
    return (
        <FormDialog
            open
            onOpenChange={(open) => !open && onClose()}
            className="max-h-[90dvh] overflow-y-auto sm:max-w-md"
            finalFocus={() => opener.current ?? false}>
            <SecretFields {...props} form={form} />
        </FormDialog>
    );
}

type SecretFieldsProps = {
    confirmation: Confirmation;
    approve: ChatConfirmations["actions"]["approveSecurely"];
    form: React.RefObject<HTMLFormElement | null>;
};

function SecretFields({ confirmation, approve, form }: SecretFieldsProps) {
    const t = useTranslations("AssistantConfirmations");
    const exportText = useTranslations("ChurchExport");
    const validation = useTranslations("Validation");
    const id = React.useId();
    const { secrets } = confirmation;
    const exporting = confirmation.operation === "export_church";
    const [acknowledged, setAcknowledged] = React.useState(false);
    const [busy, setBusy] = React.useState(false);
    const [typed, setTyped] = React.useState(false);
    useDialogForm({ dirty: typed || acknowledged, saving: busy });
    /** What is wrong in each field, once it was sent */
    const [errors, setErrors] = React.useState<Record<string, string> | null>(null);

    function check(values: FormData) {
        const found: Record<string, string> = {};
        if (secrets.includes("password")) {
            const { error } = exportPasswordFormSchema(validation).safeParse(Object.fromEntries(values));
            for (const issue of error?.issues ?? []) found[String(issue.path[0])] ??= issue.message;
        }
        if (secrets.includes("confirmation") && !String(values.get("confirmation")).trim()) found.confirmation = validation("required");
        setErrors(found);
        return Object.keys(found);
    }
    async function submit(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const { elements } = event.currentTarget;
        const values = new FormData(event.currentTarget);
        const [wrong] = check(values);
        if (wrong) return (elements.namedItem(wrong) as HTMLElement).focus();
        setBusy(true);
        const answers = Object.fromEntries(secrets.map((name) => [name, String(values.get(name))]));
        await approve(confirmation.id, answers, exporting ? acknowledged : undefined);
        setBusy(false);
    }
    return (
        <form
            ref={form}
            method="post"
            noValidate
            className="flex flex-col gap-4"
            onChange={(event) => {
                const values = new FormData(event.currentTarget);
                setTyped(secrets.some((name) => values.get(name)));
                if (errors) check(values);
            }}
            onSubmit={submit}>
            <DialogHeader>
                <DialogTitle>{t("secureTitle")}</DialogTitle>
                <DialogDescription>{t("secureDescription")}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1 rounded-lg border p-3 text-sm">
                <p className="font-medium">{confirmation.title}</p>
                {confirmation.lines.map((line, index) => (
                    <p key={index} className="text-xs text-muted-foreground">
                        {line}
                    </p>
                ))}
            </div>
            {exporting && (
                <Field orientation="horizontal">
                    <Checkbox id={id} aria-labelledby={id + "-label"} checked={acknowledged} onCheckedChange={setAcknowledged} />
                    <FieldLabel id={id + "-label"} htmlFor={id}>
                        {exportText("acknowledgement")}
                    </FieldLabel>
                </Field>
            )}
            {secrets.includes("password") && (
                <>
                    <p className="rounded-lg border bg-muted/40 p-3 text-sm">{exportText("passwordWarning")}</p>
                    {(["password", "confirmPassword"] as const).map((name) => (
                        <ExportPasswordField key={name} name={name} id={`${id}-${name}`} readOnly={busy} error={errors?.[name]} />
                    ))}
                </>
            )}
            {secrets.includes("confirmation") && (
                <Field data-invalid={!!errors?.confirmation}>
                    <FieldLabel htmlFor={`${id}-confirmation`}>{t("secret.confirmation")}</FieldLabel>
                    <Input
                        id={`${id}-confirmation`}
                        name="confirmation"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={200}
                        readOnly={busy}
                        aria-invalid={!!errors?.confirmation}
                    />
                    {errors?.confirmation && <FieldError>{errors.confirmation}</FieldError>}
                </Field>
            )}
            <DialogFooter>
                <DialogClose disabled={busy} render={<Button type="button" variant="outline" />}>
                    {t("cancel")}
                </DialogClose>
                <PendingButton type="submit" pending={busy} disabled={exporting && !acknowledged}>
                    {t("confirm")}
                </PendingButton>
            </DialogFooter>
        </form>
    );
}
