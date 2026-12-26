"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type SaveCoverageInput, saveCoverageSchema } from "@/features/schedules/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { useServerAction } from "@/hooks/use-server-action";
import { failureOf } from "@/lib/form-refusal";
import { saveCoverageAction } from "./actions";
import type { ScheduleControls } from "./staffing-controls";

type Props = ScheduleControls & {
    positionId: string;
    positionName: string;
    targetOverride: number | null;
};

export function CoverageForm({ churchId, schedule, positionId, positionName, targetOverride, version }: Props) {
    const call = useServerAction();
    const id = useId();
    const t = useTranslations("Schedules");
    const common = useTranslations("Common");
    const validation = useTranslations("Validation");
    const form = useForm<SaveCoverageInput>({
        resolver: zodResolver(saveCoverageSchema(validation)),
        defaultValues: { positionId, targetOverride },
    });

    const page = usePageForm(
        form,
        {
            id: `${schedule.serviceId}:${schedule.ministryId}`,
            values: { positionId, targetOverride },
            version,
        },
        { focus: "targetOverride" },
    );

    async function submit(values: SaveCoverageInput) {
        const result = await page.save(
            (version) => call(saveCoverageAction, churchId, schedule, values, version),
            ({ targetOverride, version }) => ({ values: { targetOverride }, version }),
        );
        if (result.ok) toast.success(t("saved"));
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
                            ref={field.ref}
                            value={field.value === null || Number.isNaN(field.value) ? "" : String(field.value)}
                            onBlur={field.onBlur}
                            onChange={(event) => {
                                const raw = event.target.value;
                                field.onChange(raw === "" ? null : Number(raw));
                            }}
                            aria-label={`${t("targetOverride")} ${positionName}`}
                            aria-invalid={fieldState.invalid}
                        />
                        <FieldError errors={[fieldState.error]} />
                    </Field>
                )}
            />
            <PendingButton
                type="submit"
                variant="outline"
                aria-label={`${t("saveTarget")} ${positionName}`}
                pending={form.formState.isSubmitting}
                pendingLabel={common("saving")}>
                {t("saveTarget")}
            </PendingButton>
            <div className="basis-full empty:hidden">
                <ActionFailure failure={failureOf(form)} current={page.current} />
            </div>
            {page.question}
        </form>
    );
}
