"use client";

import { XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Controller, useFormContext, useWatch } from "react-hook-form";
import { FileUpload } from "@/components/file-upload";
import { useDialogForm } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { SourceValues } from "./knowledge-api";

const kinds = ["text", "file", "url"] as const;

/** What a source says: a text with its question, a file or a web page. Each kind keeps what was given to it. */
export function SourceContentFields() {
    const t = useTranslations("Knowledge");
    const id = useId();
    const { control, formState, setValue } = useFormContext<SourceValues>();
    const [uploaded, setUploaded] = useState<string>();
    const [uploading, setUploading] = useState(false);
    useDialogForm({ dirty: uploading, saving: false });
    const uploadId = useWatch({ control, name: "uploadId" });
    const hasFile = useWatch({ control, name: "file" });
    const kind = useWatch({ control, name: "kind" });
    const kindNames = { text: t("kindText"), file: t("kindFile"), url: t("webPage") };
    return (
        <>
            <Controller
                name="kind"
                control={control}
                render={({ field }) => (
                    <FieldSet className="gap-2">
                        <FieldLegend variant="label">{t("kind")}</FieldLegend>
                        <div className="flex flex-wrap gap-2">
                            {kinds.map((value) => (
                                <label key={value} className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-base">
                                    <input
                                        type="radio"
                                        name={`${id}-kind`}
                                        className="accent-primary"
                                        checked={field.value === value}
                                        onChange={() => field.onChange(value)}
                                    />
                                    {kindNames[value]}
                                </label>
                            ))}
                        </div>
                    </FieldSet>
                )}
            />
            {/* Hidden, not removed: an upload goes on, and each kind keeps its fields. */}
            <div hidden={kind !== "text"} className="grid gap-4">
                <Controller
                    name="question"
                    control={control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor={`${id}-question`}>{t("question")}</FieldLabel>
                            <Input {...field} id={`${id}-question`} aria-invalid={fieldState.invalid} />
                            <FieldError errors={[fieldState.error]} />
                        </Field>
                    )}
                />
                <Controller
                    name="text"
                    control={control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor={`${id}-text`}>{t("text")}</FieldLabel>
                            <Textarea {...field} id={`${id}-text`} rows={5} aria-invalid={fieldState.invalid} />
                            <FieldError errors={[fieldState.error]} />
                        </Field>
                    )}
                />
            </div>
            <Field hidden={kind !== "file"}>
                <FieldDescription>{hasFile && !uploadId ? t("fileAttached") : t("file")}</FieldDescription>
                <FileUpload
                    accept=".pdf,.docx,.txt,.md"
                    onUploading={setUploading}
                    onUploaded={(file) => {
                        setUploaded(file.fileName);
                        setValue("uploadId", file.id, { shouldDirty: true, shouldValidate: true });
                    }}
                />
                {uploadId && (
                    <Button
                        type="button"
                        variant="outline"
                        className="justify-self-start"
                        onClick={() => {
                            setUploaded(undefined);
                            setValue("uploadId", undefined, { shouldDirty: true });
                        }}>
                        <XIcon /> {t("removeFile", { name: uploaded ?? "" })}
                    </Button>
                )}
                <FieldError errors={[formState.errors.uploadId]} />
            </Field>
            <div hidden={kind !== "url"} className="grid gap-4 sm:grid-cols-[1fr_10rem]">
                <Controller
                    name="url"
                    control={control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor={`${id}-url`}>{t("pageAddress")}</FieldLabel>
                            <Input
                                {...field}
                                id={`${id}-url`}
                                type="url"
                                inputMode="url"
                                placeholder="https://example.org/…"
                                aria-describedby={`${id}-url-help`}
                                aria-invalid={fieldState.invalid}
                            />
                            <FieldDescription id={`${id}-url-help`}>{t("webPageHelp")}</FieldDescription>
                            <FieldError errors={[fieldState.error]} />
                        </Field>
                    )}
                />
                <Controller
                    name="refreshHours"
                    control={control}
                    render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor={`${id}-refresh`}>{t("refreshHours")}</FieldLabel>
                            <Input
                                id={`${id}-refresh`}
                                ref={field.ref}
                                type="number"
                                min={1}
                                max={720}
                                value={Number.isNaN(field.value) ? "" : field.value}
                                onChange={(event) => field.onChange(event.target.valueAsNumber)}
                                onBlur={field.onBlur}
                                aria-invalid={fieldState.invalid}
                            />
                            <FieldError errors={[fieldState.error]} />
                        </Field>
                    )}
                />
            </div>
        </>
    );
}
