"use client";

import { useTimeZone, useTranslations } from "next-intl";
import { useId } from "react";
import { Controller, useFormContext } from "react-hook-form";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { SourceValues } from "./knowledge-api";

/** When a source answers, before which others, and whether it does at all. */
export function SourceValidityFields() {
    const t = useTranslations("Knowledge");
    const zone = useTimeZone() ?? "UTC";
    const id = useId();
    const { control } = useFormContext<SourceValues>();
    return (
        <>
            <div className="grid gap-3 sm:grid-cols-2">
                {(["startsAt", "endsAt"] as const).map((name) => (
                    <Controller
                        key={name}
                        name={name}
                        control={control}
                        render={({ field, fieldState }) => (
                            <Field data-invalid={fieldState.invalid}>
                                <FieldLabel htmlFor={`${id}-${name}`}>{t(name)}</FieldLabel>
                                <Input {...field} id={`${id}-${name}`} type="datetime-local" aria-invalid={fieldState.invalid} />
                                <FieldError errors={[fieldState.error]} />
                            </Field>
                        )}
                    />
                ))}
                <p className="text-muted-foreground text-sm sm:col-span-2">{t("timeZone", { zone })}</p>
            </div>
            <Controller
                name="priority"
                control={control}
                render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                        <FieldLabel htmlFor={`${id}-priority`}>{t("priority")}</FieldLabel>
                        <Input
                            {...field}
                            id={`${id}-priority`}
                            type="number"
                            min={0}
                            max={100}
                            aria-describedby={`${id}-priority-hint`}
                            aria-invalid={fieldState.invalid}
                            onChange={(event) => field.onChange(event.target.valueAsNumber)}
                            value={Number.isNaN(field.value) ? "" : field.value}
                        />
                        <FieldDescription id={`${id}-priority-hint`}>{t("priorityHint")}</FieldDescription>
                        <FieldError errors={[fieldState.error]} />
                    </Field>
                )}
            />
            <Controller
                name="published"
                control={control}
                render={({ field }) => (
                    <Field orientation="horizontal">
                        <Checkbox
                            id={`${id}-published`}
                            aria-labelledby={`${id}-published-label`}
                            checked={field.value}
                            onCheckedChange={(checked) => field.onChange(checked === true)}
                        />
                        <FieldLabel id={`${id}-published-label`} htmlFor={`${id}-published`}>
                            {t("published")}
                        </FieldLabel>
                    </Field>
                )}
            />
        </>
    );
}
