"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { Field, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type ResolveServiceTimeInput, resolveServiceTimeSchema } from "@/features/services/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { resolveServiceTimeAction } from "./actions";
import type { ResolveTimeFormProps } from "./resolve-time-dialog";

export function ResolveTimeForm({ churchId, service }: ResolveTimeFormProps) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const id = useId();
    const [resolver] = useState(() => zodResolver(resolveServiceTimeSchema(validation, service.pendingTimes.start ? "start" : "end")));
    const form = useForm<ResolveServiceTimeInput>({ resolver, defaultValues: {} });
    const [start, end] = useWatch({ control: form.control, name: ["start", "end"] });
    const { close } = useDialogForm({ dirty: Boolean(start || end), saving: form.formState.isSubmitting });

    async function submit(input: ResolveServiceTimeInput) {
        const result = await call(resolveServiceTimeAction, churchId, service.id, input, service.version);
        if (!result.ok) return applyRefusal(form, result, { INVALID_SERVICE_INTERVAL: "end" });
        toast.success(t(result.data === "resolved" ? "timeResolved" : "timeSaved"));
        close();
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
            {(["start", "end"] as const).map((endpoint) => {
                const pending = service.pendingTimes[endpoint];
                if (!pending) return null;
                const fieldId = `${id}-${endpoint}`;
                const label = t(endpoint === "start" ? "startTime" : "endTime");
                return (
                    <Controller
                        key={endpoint}
                        name={endpoint}
                        control={form.control}
                        // Either one is enough: choosing the other takes back what this one asked for
                        rules={{ deps: endpoint === "start" ? "end" : "start" }}
                        render={({ field, fieldState }) =>
                            pending.reason !== "repeated" ? (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
                                    <Input
                                        id={fieldId}
                                        type="time"
                                        value={field.value?.kind === "time" ? field.value.time : ""}
                                        ref={field.ref}
                                        aria-invalid={fieldState.invalid}
                                        onChange={(event) =>
                                            field.onChange(event.target.value ? { kind: "time", time: event.target.value } : null)
                                        }
                                    />
                                    <FieldError errors={[fieldState.error]} />
                                </Field>
                            ) : (
                                <FieldSet className="gap-2" data-invalid={fieldState.invalid}>
                                    <FieldLegend>{label}</FieldLegend>
                                    {pending.offsets.map((offset, index) => (
                                        <label key={offset} className="flex items-center gap-2 text-base">
                                            <input
                                                type="radio"
                                                name={fieldId}
                                                ref={index === 0 ? field.ref : undefined}
                                                className="accent-primary"
                                                checked={field.value?.kind === "offset" && field.value.offset === offset}
                                                onChange={() => field.onChange({ kind: "offset", offset })}
                                            />
                                            {t("offset", { offset: offset.replace("-", "−") })}
                                        </label>
                                    ))}
                                    <FieldError errors={[fieldState.error]} />
                                </FieldSet>
                            )
                        }
                    />
                );
            })}
            <FormDialogFooter submitLabel={t("saveTime")} failure={failureOf(form)} />
        </form>
    );
}
