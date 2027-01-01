"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useId, useMemo } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { FormDialogFooter, useDialogForm } from "@/components/form-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import {
    type UpdateMinistryPersonPositionsFormValues,
    type UpdateMinistryPersonPositionsInput,
    updateMinistryPersonPositionsSchema,
} from "@/features/ministries/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { updateMinistryPersonPositionsAction } from "../actions";
import type { EditedPerson, PersonPositionsFormProps } from "./person-positions-dialog";

const initialValues = (person: EditedPerson): UpdateMinistryPersonPositionsFormValues =>
    person.allPositions ? { allPositions: true } : { allPositions: false, positionIds: person.positions.map(({ id }) => id) };

const samePositions = (one: UpdateMinistryPersonPositionsFormValues, other: UpdateMinistryPersonPositionsFormValues) => {
    const chosen = (values: UpdateMinistryPersonPositionsFormValues) =>
        values.allPositions ? "any" : [...(values.positionIds ?? [])].sort().join();
    return chosen(one) === chosen(other);
};

/** Whether a serving person is open to any Position or limited to specific active ones. */
export function PersonPositionsForm({ churchId, ministryId, person, positions }: PersonPositionsFormProps) {
    const t = useTranslations("Ministries");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const id = useId();

    const schema = useMemo(() => updateMinistryPersonPositionsSchema(tValidation), [tValidation]);
    const form = useForm<UpdateMinistryPersonPositionsFormValues, unknown, UpdateMinistryPersonPositionsInput>({
        resolver: zodResolver(schema),
        defaultValues: initialValues(person),
    });

    const allPositions = useWatch({ control: form.control, name: "allPositions" });
    // The order says nothing, nor what stays ticked under "Any Position"
    const dirty = useWatch({ control: form.control, compute: (values) => !samePositions(values, initialValues(person)) });
    const { close } = useDialogForm({ dirty, saving: form.formState.isSubmitting });

    async function onSubmit(values: UpdateMinistryPersonPositionsInput) {
        const result = await call(updateMinistryPersonPositionsAction, churchId, ministryId, person.id, values, person.version);
        if (!result.ok)
            return applyRefusal(form, result, {
                MINISTRY_PERSON_POSITION_INVALID: "positionIds",
                MINISTRY_PERSON_POSITIONS_REQUIRED: "positionIds",
            });
        toast.success(t("personPositionsSaved", { name: person.name }));
        close();
    }

    return (
        <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
            <Controller
                name="allPositions"
                control={form.control}
                render={({ field }) => (
                    <FieldSet className="gap-2">
                        <FieldLegend variant="label">{t("positionScopeLegend")}</FieldLegend>
                        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-base">
                            <input
                                type="radio"
                                name={`${id}-scope`}
                                className="mt-0.5 accent-primary"
                                checked={field.value === true}
                                onChange={() => {
                                    field.onChange(true);
                                    form.clearErrors("positionIds");
                                }}
                            />
                            <span className="flex flex-col gap-0.5">
                                <span className="font-medium">{t("anyPosition")}</span>
                                <span className="text-muted-foreground">{t("anyPositionHint")}</span>
                            </span>
                        </label>
                        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-base">
                            <input
                                type="radio"
                                name={`${id}-scope`}
                                className="mt-0.5 accent-primary"
                                checked={field.value === false}
                                onChange={() => {
                                    field.onChange(false);
                                    const current = form.getValues("positionIds");
                                    if (!Array.isArray(current)) {
                                        form.setValue(
                                            "positionIds",
                                            person.positions.map(({ id: posId }) => posId),
                                        );
                                    }
                                }}
                            />
                            <span className="flex flex-col gap-0.5">
                                <span className="font-medium">{t("specificPositions")}</span>
                                <span className="text-muted-foreground">{t("specificPositionsHint")}</span>
                            </span>
                        </label>
                    </FieldSet>
                )}
            />
            {!allPositions && (
                <Controller
                    name="positionIds"
                    control={form.control}
                    defaultValue={person.positions.map(({ id: posId }) => posId)}
                    render={({ field, fieldState }) => {
                        const selected = Array.isArray(field.value) ? field.value : [];
                        return (
                            <FieldSet data-invalid={fieldState.invalid} className="gap-2">
                                <FieldLegend variant="label">{t("specificPositionsLegend")}</FieldLegend>
                                <div className="divide-y rounded-lg border">
                                    {positions.map((position, index) => {
                                        const checkboxId = `${id}-pos-${position.id}`;
                                        const labelId = `${checkboxId}-label`;
                                        const checked = selected.includes(position.id);
                                        return (
                                            <Field key={position.id} orientation="horizontal" className="px-3 py-2.5">
                                                {/* Base UI renders the checkbox as a span: aria-labelledby names it */}
                                                <Checkbox
                                                    ref={index === 0 ? field.ref : undefined}
                                                    id={checkboxId}
                                                    aria-labelledby={labelId}
                                                    checked={checked}
                                                    onCheckedChange={(nextChecked) => {
                                                        field.onChange(
                                                            nextChecked
                                                                ? [...selected, position.id]
                                                                : selected.filter((item) => item !== position.id),
                                                        );
                                                    }}
                                                />
                                                <FieldLabel id={labelId} htmlFor={checkboxId} className="font-normal">
                                                    {position.name}
                                                </FieldLabel>
                                            </Field>
                                        );
                                    })}
                                </div>
                                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                            </FieldSet>
                        );
                    }}
                />
            )}
            <FormDialogFooter submitLabel={t("savePersonPositions")} pendingLabel={t("savingPersonPositions")} failure={failureOf(form)} />
        </form>
    );
}
