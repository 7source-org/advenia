"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { toastFailure } from "@/components/action-failure";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type SaveCoverageInput, type Schedule, saveCoverageSchema } from "@/features/schedules/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { saveCoverageAction } from "./actions";
import type { ScheduleControls } from "./staffing-controls";

type Props = ScheduleControls & {
    position: Schedule["positions"][number];
};

export function CoverageForm({ churchId, schedule, position, version }: Props) {
    const call = useServerAction();
    const id = useId();
    const t = useTranslations("Schedules");
    const validation = useTranslations("Validation");
    const form = useForm<SaveCoverageInput>({
        resolver: zodResolver(saveCoverageSchema(validation)),
        defaultValues: { positionId: position.positionId, targetOverride: position.targetOverride },
    });

    async function submit(values: SaveCoverageInput) {
        const result = await call(saveCoverageAction, churchId, schedule, values, version);
        if (result.ok) toast.success(t("saved"));
        else toastFailure(result);
    }

    return (
        <form method="post" className="flex flex-wrap items-end gap-2" onSubmit={form.handleSubmit(submit)} noValidate>
            <Controller
                name="targetOverride"
                control={form.control}
                render={({ field, fieldState }) => (
                    <Field className="w-fit" data-invalid={fieldState.invalid}>
                        <FieldLabel htmlFor={id}>{t("targetOverride")}</FieldLabel>
                        <Input
                            id={id}
                            name={field.name}
                            type="number"
                            min={1}
                            max={2147483647}
                            step={1}
                            value={field.value === null || Number.isNaN(field.value) ? "" : String(field.value)}
                            onBlur={field.onBlur}
                            onChange={(event) => {
                                const raw = event.target.value;
                                field.onChange(raw === "" ? null : Number(raw));
                            }}
                            aria-invalid={fieldState.invalid}
                            disabled={form.formState.isSubmitting}
                        />
                        <FieldError errors={[fieldState.error]} />
                    </Field>
                )}
            />
            <Button type="submit" variant="outline" disabled={form.formState.isSubmitting}>
                {t("saveTarget")}
            </Button>
        </form>
    );
}
