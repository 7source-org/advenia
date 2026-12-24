"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormDialogFooter } from "@/components/form-dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type CreateServiceSeriesInput, type ServiceSeriesSuggestion, createServiceSeriesFormSchema } from "@/features/services/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { createServiceSeriesAction } from "./actions";
import { SERVICE_FIELD_OF_CODE, ServiceField, ServiceHoursFields, WeekdayField } from "./service-fields";
import { ServicePlanField } from "./service-plan-editor";
import type { CreateServiceSeriesFormProps } from "./service-series-dialog";
import { useServiceDialogForm } from "./use-service-dialog-form";

type Choice = ServiceSeriesSuggestion["key"] | "custom";

export function CreateServiceSeriesForm({ churchId, today, suggestions, weekdays, availableMinistries }: CreateServiceSeriesFormProps) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const id = useId();
    const [choice, setChoice] = useState<Choice>("custom");
    const [initial] = useState<CreateServiceSeriesInput>({
        ...filledBy("custom"),
        effectiveStartDate: today,
        startTime: "",
        endTime: "",
        endsNextDay: false,
        ministries: [],
    });
    const [resolver] = useState(() => zodResolver(createServiceSeriesFormSchema(validation)));
    const form = useForm<CreateServiceSeriesInput>({ resolver, defaultValues: initial });
    const { isSubmitted } = form.formState;
    const { close } = useServiceDialogForm(form, initial);
    const choices = [
        { value: "custom" as const, label: t("customSeries") },
        ...suggestions.map(({ key }) => ({ value: key, label: t(`suggestions.${key}`) })),
    ];

    /** The name and weekday a choice of "Start from" fills in. */
    function filledBy(value: Choice) {
        const suggestion = suggestions.find(({ key }) => key === value);
        return suggestion ? { name: t(`suggestions.${suggestion.key}`), weekday: suggestion.weekday } : { name: "", weekday: 1 };
    }

    function startFrom(value: Choice | null) {
        if (value === null) return;
        const [previous, next] = [filledBy(choice), filledBy(value)];
        setChoice(value);
        // What the person changed by hand stays; an error about what is filled in goes away
        if (form.getValues("name") === previous.name) form.setValue("name", next.name, { shouldValidate: isSubmitted });
        if (form.getValues("weekday") === previous.weekday) form.setValue("weekday", next.weekday);
    }

    async function save(values: CreateServiceSeriesInput) {
        const result = await call(createServiceSeriesAction, churchId, values);
        if (!result.ok)
            return applyRefusal(form, result, { ...SERVICE_FIELD_OF_CODE, INVALID_SERIES_EFFECTIVE_DATE: "effectiveStartDate" });
        toast.success(t("seriesCreated"));
        close();
    }

    return (
        <FormProvider {...form}>
            <form method="post" onSubmit={form.handleSubmit(save)} noValidate className="grid gap-4">
                <Field>
                    <FieldLabel htmlFor={`${id}-suggestion`}>{t("seriesPattern")}</FieldLabel>
                    <Select items={choices} value={choice} onValueChange={startFrom}>
                        <SelectTrigger id={`${id}-suggestion`} className="w-full">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {choices.map(({ value, label }) => (
                                <SelectItem key={value} value={value}>
                                    {label}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </Field>
                <ServiceField name="name" label={t("name")} />
                <WeekdayField weekdays={weekdays} />
                <ServiceField name="effectiveStartDate" label={t("effectiveStartDate")} type="date" />
                <ServiceHoursFields />
                <ServicePlanField availableMinistries={availableMinistries} mode="series" />
                <FormDialogFooter submitLabel={t("createSeries")} failure={failureOf(form)} />
            </form>
        </FormProvider>
    );
}
