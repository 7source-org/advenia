"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormProvider, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { FormDialogFooter } from "@/components/form-dialog";
import { type ServiceSeriesEditFormInput, type UpdateServiceSeriesInput, serviceSeriesEditFormSchema } from "@/features/services/schemas";
import type { ConfirmResult } from "@/hooks/use-confirm";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { updateServiceSeriesAction } from "./actions";
import { DraftDiscardConfirmation, useDraftDiscardConfirmation } from "./draft-discard-confirmation";
import { SERVICE_FIELD_OF_CODE, ServiceField, ServiceHoursFields, WeekdayField } from "./service-fields";
import { planToInput, samePlanInput } from "./service-plan";
import { ServicePlanField } from "./service-plan-editor";
import type { EditServiceSeriesFormProps } from "./service-series-dialog";
import { useServiceDialogForm } from "./use-service-dialog-form";

const plainFields = ["name", "weekday", "startTime", "endTime", "endsNextDay"] as const;

export function EditServiceSeriesForm({ churchId, today, weekdays, availableMinistries, series }: EditServiceSeriesFormProps) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const confirmation = useDraftDiscardConfirmation();
    const initial = valuesAt(series.effectiveStartDate > today ? series.effectiveStartDate : today);
    const [resolver] = useState(() => zodResolver(serviceSeriesEditFormSchema(validation)));
    const form = useForm<ServiceSeriesEditFormInput>({ resolver, defaultValues: initial });
    const { isSubmitted } = form.formState;
    const { close } = useServiceDialogForm(form, initial);
    const effectiveDate = useWatch({ control: form.control, name: "effectiveDate" });
    const pattern = patternAt(effectiveDate);

    function patternAt(date: string) {
        return series.patterns.findLast((pattern) => pattern.effectiveDate <= date) ?? series.patterns[0];
    }

    /** What the series does from that date on, before any change. */
    function valuesAt(date: string): ServiceSeriesEditFormInput {
        const pattern = patternAt(date);
        return { ...pattern, effectiveDate: date, ministries: planToInput(pattern.ministries) };
    }

    /** Fills in what the series does from the new date on; what the person changed by hand stays. */
    function changeDate(previous: string, next: string) {
        const [before, after] = [valuesAt(previous), valuesAt(next)];
        for (const field of plainFields) {
            if (form.getValues(field) === before[field]) form.setValue(field, after[field], { shouldValidate: isSubmitted });
        }
        if (samePlanInput(form.getValues("ministries"), before.ministries)) {
            form.setValue("ministries", after.ministries, { shouldValidate: isSubmitted });
        }
    }

    async function submit(values: ServiceSeriesEditFormInput, discardDraftIds?: string[]): Promise<ConfirmResult> {
        const before = valuesAt(values.effectiveDate);
        const changes: Partial<UpdateServiceSeriesInput> = {};
        for (const field of plainFields) if (values[field] !== before[field]) Object.assign(changes, { [field]: values[field] });
        if (!samePlanInput(values.ministries, before.ministries)) changes.ministries = values.ministries;
        if (Object.keys(changes).length === 0) {
            toast.success(t("unchanged"));
            close();
            return { ok: true };
        }
        const payload = { ...changes, effectiveDate: values.effectiveDate, ...(discardDraftIds && { discardDraftIds }) };
        const result = await call(updateServiceSeriesAction, churchId, series.id, payload, series.version);
        if (confirmation.requireConfirmation(result, (ids) => submit(values, ids))) return { ok: false };
        if (!result.ok) return result;
        toast.success(t("seriesUpdated"));
        close();
        return { ok: true };
    }

    async function save(values: ServiceSeriesEditFormInput) {
        const result = await submit(values);
        if (!result.ok) applyRefusal(form, result, { ...SERVICE_FIELD_OF_CODE, INVALID_SERIES_EFFECTIVE_DATE: "effectiveDate" });
    }

    return (
        <FormProvider {...form}>
            <form method="post" onSubmit={form.handleSubmit(save)} noValidate className="grid gap-4">
                <ServiceField name="name" label={t("name")} />
                <WeekdayField weekdays={weekdays} />
                <ServiceField name="effectiveDate" label={t("effectiveDate")} type="date" onChange={changeDate} />
                <ServiceHoursFields />
                <ServicePlanField
                    key={pattern.effectiveDate}
                    availableMinistries={availableMinistries}
                    initialPlan={pattern.ministries}
                    mode="series"
                />
                <FormDialogFooter submitLabel={t("save")} failure={failureOf(form)} />
                <DraftDiscardConfirmation confirmation={confirmation} />
            </form>
        </FormProvider>
    );
}
