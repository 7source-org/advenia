"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { DialogFooter } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type CreatePositionInput, createPositionSchema } from "@/features/positions/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { savePositionAction } from "./position-actions";
import type { PositionFormProps } from "./position-dialog";

/** A new Position or, with `current`, a change to that one as it was when the dialog opened. */
export function PositionForm({ churchId, ministryId, current: opened, onSaved }: PositionFormProps) {
    const t = useTranslations("Positions");
    const tCommon = useTranslations("Common");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const [current] = useState(opened);
    const id = useId();
    const form = useForm<CreatePositionInput>({
        resolver: zodResolver(createPositionSchema(validation)),
        defaultValues: { name: current?.name ?? "", defaultCoverage: current?.defaultCoverage ?? 1 },
    });

    async function submit(input: CreatePositionInput) {
        const result = await call(savePositionAction, churchId, ministryId, input, current && { id: current.id, version: current.version });
        if (!result.ok) return applyRefusal(form, result, { POSITION_NAME_TAKEN: "name" });
        toast.success(t(current ? "updated" : "created"));
        onSaved();
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
            {(["name", "defaultCoverage"] as const).map((name) => {
                const numeric = name === "defaultCoverage";
                const fieldId = `${id}-${name}`;
                return (
                    <Controller
                        key={name}
                        name={name}
                        control={form.control}
                        render={({ field, fieldState: { error } }) => (
                            <Field data-invalid={!!error}>
                                <FieldLabel htmlFor={fieldId}>{t(name)}</FieldLabel>
                                <Input
                                    id={fieldId}
                                    type={numeric ? "number" : "text"}
                                    {...field}
                                    autoComplete="off"
                                    inputMode={numeric ? "numeric" : undefined}
                                    min={numeric ? 1 : undefined}
                                    value={Number.isNaN(field.value) ? "" : field.value}
                                    onChange={(event) => field.onChange(numeric ? event.target.valueAsNumber : event.target.value)}
                                    aria-invalid={!!error}
                                />
                                <FieldError errors={[error]} />
                            </Field>
                        )}
                    />
                );
            })}
            <ActionFailure failure={failureOf(form)} />
            <DialogFooter>
                <PendingButton type="submit" pending={form.formState.isSubmitting} pendingLabel={tCommon("saving")}>
                    {t(current ? "save" : "create")}
                </PendingButton>
            </DialogFooter>
        </form>
    );
}
