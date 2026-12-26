"use client";

import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { RETENTION_MONTHS, retentionMonthsSchema } from "@/features/privacy/schemas";
import type { Church } from "@/features/churches/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { previewRetentionAction, updateRetentionAction } from "./actions";

type FormValues = { months: Church["retentionMonths"] };

export function RetentionSetting({
    churchId,
    version,
    initial,
}: {
    churchId: string;
    version: string;
    initial: Church["retentionMonths"];
}) {
    const t = useTranslations("Privacy");
    const common = useTranslations("Common");
    const call = useServerAction();
    const format = useFormatter();
    const form = useForm<FormValues>({ defaultValues: { months: initial } });
    const page = usePageForm(form, { id: churchId, values: { months: initial }, version }, { focus: "months" });
    const value = useWatch({ control: form.control, name: "months" });
    /** What a period shorter than the saved one would remove, for that period alone */
    const [previewed, setPreviewed] = useState<{ months: FormValues["months"]; count: number; removalDate: string | null } | null>(null);
    const preview = previewed?.months === value ? previewed : null;
    const shortening = value !== null && (initial === null || value < initial);
    const pending = form.formState.isSubmitting;

    async function submit({ months }: FormValues) {
        if (!form.formState.isDirty) {
            toast.success(common("unchanged"));
            return;
        }
        if (shortening && !preview) {
            const result = await call(previewRetentionAction, churchId, months);
            if (!result.ok) return applyRefusal(form, result);
            const { count, removalDate } = result.data;
            return setPreviewed({ months, count, removalDate: removalDate?.toISOString() ?? null });
        }
        const result = await page.save(
            (version) => call(updateRetentionAction, churchId, months, version),
            ({ months, version }) => ({ values: { months }, version }),
        );
        if (!result.ok) return;
        toast.success(t("retentionSaved"));
        setPreviewed(null);
    }

    const items = RETENTION_MONTHS.map((months) => ({ value: String(months), label: t("retentionMonths", { months }) }));
    items.push({ value: "never", label: t("retentionNever") });
    return (
        <form method="post" onSubmit={form.handleSubmit(submit)} noValidate className="flex flex-col items-start gap-3 border-b pb-4">
            <Controller
                name="months"
                control={form.control}
                render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                        <FieldLabel id="retention-label">{t("retentionTitle")}</FieldLabel>
                        <Select
                            items={items}
                            value={field.value === null ? "never" : String(field.value)}
                            onValueChange={(next) => {
                                if (next !== null) field.onChange(retentionMonthsSchema.parse(next === "never" ? null : Number(next)));
                            }}>
                            <SelectTrigger ref={field.ref} aria-labelledby="retention-label" aria-invalid={fieldState.invalid}>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {items.map((item) => (
                                    <SelectItem key={item.value} value={item.value}>
                                        {item.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <FieldError errors={[fieldState.error]} />
                    </Field>
                )}
            />
            {value === null && <p className="text-sm text-muted-foreground">{t("retentionNeverReminder")}</p>}
            {preview && (
                <p role="status">
                    {preview.removalDate
                        ? t("retentionPreviewCount", {
                              count: preview.count,
                              date: format.dateTime(new Date(preview.removalDate), "text"),
                          })
                        : t("retentionPreviewEmpty")}
                </p>
            )}
            <ActionFailure failure={failureOf(form)} current={page.current} />
            <PendingButton type="submit" variant="outline" pending={pending} pendingLabel={common("saving")}>
                {shortening && !preview ? t("retentionPreview") : t("retentionSave")}
            </PendingButton>
            {page.question}
        </form>
    );
}
