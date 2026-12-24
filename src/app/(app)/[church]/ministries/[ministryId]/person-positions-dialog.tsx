"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useId, useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import {
    type MinistryPersonPosition,
    type UpdateMinistryPersonPositionsFormValues,
    type UpdateMinistryPersonPositionsInput,
    updateMinistryPersonPositionsSchema,
} from "@/features/ministries/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { updateMinistryPersonPositionsAction } from "../actions";

type PersonPositionsDialogProps = {
    churchId: string;
    ministryId: string;
    ministryName: string;
    person: {
        personId: string;
        name: string;
        allPositions: boolean;
        positions: readonly MinistryPersonPosition[];
        version: string;
    };
    activePositions: readonly MinistryPersonPosition[];
};

const initialValues = (person: PersonPositionsDialogProps["person"]): UpdateMinistryPersonPositionsFormValues =>
    person.allPositions ? { allPositions: true } : { allPositions: false, positionIds: person.positions.map(({ id }) => id) };

/** Manager dialog to configure whether a serving Person is open to any Position or limited to specific active ones. */
export function PersonPositionsDialog({ churchId, ministryId, ministryName, person, activePositions }: PersonPositionsDialogProps) {
    const t = useTranslations("Ministries");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const [open, setOpen] = useState(false);
    const [version, setVersion] = useState(person.version);
    const id = useId();

    const schema = useMemo(() => updateMinistryPersonPositionsSchema(tValidation), [tValidation]);
    const form = useForm<UpdateMinistryPersonPositionsFormValues, unknown, UpdateMinistryPersonPositionsInput>({
        resolver: zodResolver(schema),
        defaultValues: initialValues(person),
    });

    const allPositions = useWatch({ control: form.control, name: "allPositions" });

    function handleOpenChange(next: boolean) {
        setOpen(next);
        if (next) {
            form.reset(initialValues(person));
            setVersion(person.version);
        }
    }

    async function onSubmit(values: UpdateMinistryPersonPositionsInput) {
        const result = await call(updateMinistryPersonPositionsAction, churchId, ministryId, person.personId, values, version);
        if (!result.ok)
            return applyRefusal(form, result, {
                MINISTRY_PERSON_POSITION_INVALID: "positionIds",
                MINISTRY_PERSON_POSITIONS_REQUIRED: "positionIds",
            });
        toast.success(t("personPositionsSaved", { name: person.name }));
        setOpen(false);
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger render={<Button variant="outline" size="sm" aria-label={t("editPersonPositionsFor", { name: person.name })} />}>
                {t("editPersonPositions")}
            </DialogTrigger>
            <DialogContent className="max-h-[90dvh] overflow-y-auto">
                <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t("editPersonPositionsTitle", { name: person.name })}</DialogTitle>
                        <DialogDescription>
                            {t("editPersonPositionsDescription", { name: person.name, ministry: ministryName })}
                        </DialogDescription>
                    </DialogHeader>
                    <Controller
                        name="allPositions"
                        control={form.control}
                        render={({ field }) => (
                            <FieldSet className="gap-2">
                                <FieldLegend variant="label">{t("positionScopeLegend")}</FieldLegend>
                                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm">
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
                                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm">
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
                                            {activePositions.map((position, index) => {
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
                    <ActionFailure failure={failureOf(form)} />
                    <DialogFooter>
                        <PendingButton type="submit" pending={form.formState.isSubmitting} pendingLabel={t("savingPersonPositions")}>
                            {t("savePersonPositions")}
                        </PendingButton>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
