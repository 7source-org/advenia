"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { FileUpload } from "@/components/file-upload";
import { FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type StartChurchImportInput, startChurchImportSchema } from "@/features/church-transfer/schemas";
import type { Upload } from "@/features/uploads/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { startChurchImportAction } from "./actions";

type ImportChurchFormProps = {
    maxSizeMb: number;
    /** Base URL shown in the slug hint */
    appUrl: string;
};

/** The refusals about the file itself: another file is needed. */
const FILE_REFUSALS = ["CHURCH_IMPORT_NOT_AN_EXPORT", "CHURCH_IMPORT_FORMAT_TOO_NEW", "CHURCH_IMPORT_CORRUPTED", "UPLOAD_NOT_CLAIMABLE"];

const fieldOfCode: Partial<Record<string, keyof StartChurchImportInput>> = {
    CHURCH_IMPORT_SLUG_TAKEN: "slug",
    CHURCH_IMPORT_WRONG_PASSWORD: "password",
    ...Object.fromEntries(FILE_REFUSALS.map((code) => [code, "uploadId"])),
};

/** Brings a Church from another Instance: its export, the password, and another address once the exported one is refused. */
export function ImportChurchForm({ maxSizeMb, appUrl }: ImportChurchFormProps) {
    const t = useTranslations("Churches.import");
    const tChurches = useTranslations("Churches");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const schema = useMemo(() => startChurchImportSchema(tValidation), [tValidation]);
    const form = useForm<StartChurchImportInput>({ resolver: zodResolver(schema), defaultValues: { uploadId: "", password: "" } });
    const [file, setFile] = useState<Upload | null>(null);
    /** The address refused, and whose: from then on another is asked for */
    const [taken, setTaken] = useState<{ slug: string; church: string } | null>(null);
    const slug = useWatch({ control: form.control, name: "slug" });
    const { isSubmitting } = form.formState;
    const [uploading, setUploading] = useState(false);
    const passwordTyped = useWatch({ control: form.control, compute: ({ password }) => password !== "" });
    // An address is only asked for with a file
    const { close } = useDialogForm({ dirty: uploading || !!file || passwordTyped, saving: isSubmitting });

    function choose(upload: Upload | null) {
        setFile(upload);
        setTaken(null);
        form.setValue("slug", undefined);
        form.setValue("uploadId", upload?.id ?? "");
        form.clearErrors();
    }

    async function onSubmit(values: StartChurchImportInput) {
        const result = await call(startChurchImportAction, values);
        if (result.ok) {
            toast.success(t("started", { church: result.data.sourceChurchName }));
            return close();
        }
        const { code, details } = result;
        if (code === "CHURCH_IMPORT_SLUG_TAKEN") {
            const refused = details as { slug: string; sourceChurchName: string };
            // At once: the refusal is shown at the field this brings, which takes the focus
            flushSync(() => setTaken({ slug: refused.slug, church: refused.sourceChurchName }));
            form.setValue("slug", refused.slug);
        } else if (code && FILE_REFUSALS.includes(code)) {
            flushSync(() => choose(null));
        }
        applyRefusal(form, result, fieldOfCode);
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
            <p className="bg-muted/40 rounded-lg border p-4 text-base">{t("allOrNothing")}</p>
            <FieldGroup>
                <Controller
                    name="uploadId"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid} role="group" aria-labelledby="import-file-label">
                            <FieldTitle id="import-file-label">{t("file")}</FieldTitle>
                            {file ? (
                                <div role="status" className="flex flex-wrap items-center gap-2 text-base">
                                    <span className="break-all">{t("fileReady", { name: file.fileName })}</span>
                                    <Button type="button" variant="outline" size="sm" disabled={isSubmitting} onClick={() => choose(null)}>
                                        {t("changeFile")}
                                    </Button>
                                </div>
                            ) : (
                                <FileUpload
                                    ref={field.ref}
                                    purpose="churchImport"
                                    accept=".advenia"
                                    onUploaded={choose}
                                    onUploading={setUploading}
                                />
                            )}
                            <FieldDescription>{t("fileHint", { max: maxSizeMb })}</FieldDescription>
                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </Field>
                    )}
                />
                <Controller
                    name="password"
                    control={form.control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor="import-password">{t("password")}</FieldLabel>
                            <Input
                                {...field}
                                id="import-password"
                                type="password"
                                autoComplete="off"
                                aria-invalid={fieldState.invalid}
                                aria-describedby="import-password-description"
                            />
                            <FieldDescription id="import-password-description">{t("passwordHint")}</FieldDescription>
                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </Field>
                    )}
                />
                {taken && (
                    <Controller
                        name="slug"
                        control={form.control}
                        render={({ field, fieldState }) => (
                            <Field data-invalid={fieldState.invalid}>
                                <p className="text-base">{t("slugTaken", taken)}</p>
                                <FieldLabel htmlFor="import-slug">{t("slug")}</FieldLabel>
                                <Input
                                    {...field}
                                    value={field.value ?? ""}
                                    id="import-slug"
                                    autoComplete="off"
                                    spellCheck={false}
                                    aria-invalid={fieldState.invalid}
                                />
                                <FieldDescription>{tChurches("slugHint", { url: `${appUrl}/${slug || "…"}` })}</FieldDescription>
                                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                            </Field>
                        )}
                    />
                )}
            </FieldGroup>
            <FormDialogFooter submitLabel={t("start")} pendingLabel={t("starting")} failure={failureOf(form)} pending={isSubmitting} />
        </form>
    );
}
