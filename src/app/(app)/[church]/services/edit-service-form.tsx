"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormDialogFooter } from "@/components/form-dialog";
import { clocksGoBackOn } from "@/features/services/clock-change";
import { type CreateServiceInput, type UpdateServiceInput, serviceFormSchema } from "@/features/services/schemas";
import type { ConfirmResult } from "@/hooks/use-confirm";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { updateServiceAction } from "./actions";
import { DraftDiscardConfirmation, useDraftDiscardConfirmation } from "./draft-discard-confirmation";
import type { EditServiceFormProps } from "./service-dialog";
import { SERVICE_FIELD_OF_CODE, ServiceField, ServiceHoursFields } from "./service-fields";
import { planToInput, samePlanInput } from "./service-plan";
import { ServicePlanField } from "./service-plan-editor";
import { useServiceDialogForm } from "./use-service-dialog-form";

const plainFields = ["name", "localDate", "startTime", "endTime", "endsNextDay"] as const;

export function EditServiceForm({ churchId, href, month, timeZone, availableMinistries, service }: EditServiceFormProps) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const router = useRouter();
    const confirmation = useDraftDiscardConfirmation();
    const { name, localDate, startTime, endTime, endsNextDay } = service;
    const plan = planToInput(service.ministries);
    const initial: CreateServiceInput = { name, localDate, startTime, endTime, endsNextDay, ministries: plan };
    const [resolver] = useState(() => zodResolver(serviceFormSchema(validation, (date) => clocksGoBackOn(date, timeZone))));
    const form = useForm<CreateServiceInput>({ resolver, defaultValues: initial });
    const { close } = useServiceDialogForm(form, initial);

    async function submit(values: CreateServiceInput, discardDraftIds?: string[]): Promise<ConfirmResult> {
        const payload: UpdateServiceInput = {};
        for (const field of plainFields) if (values[field] !== initial[field]) Object.assign(payload, { [field]: values[field] });
        const ministries = values.ministries ?? [];
        if (!samePlanInput(ministries, plan)) payload.ministries = ministries;
        if (Object.keys(payload).length === 0) {
            toast.success(t("unchanged"));
            close();
            return { ok: true };
        }
        if (discardDraftIds) payload.discardDraftIds = discardDraftIds;
        const result = await call(updateServiceAction, churchId, service.id, payload, service.version);
        if (confirmation.requireConfirmation(result, (ids) => submit(values, ids))) return { ok: false };
        if (!result.ok) return result;
        toast.success(t("updated"));
        close();
        const savedMonth = result.data.slice(0, 7);
        if (savedMonth !== month) router.push(`${href}?month=${savedMonth}`);
        return { ok: true };
    }

    async function save(values: CreateServiceInput) {
        const result = await submit(values);
        if (!result.ok) applyRefusal(form, result, SERVICE_FIELD_OF_CODE);
    }

    return (
        <FormProvider {...form}>
            <form method="post" onSubmit={form.handleSubmit(save)} noValidate className="grid gap-4">
                <ServiceField name="name" label={t("name")} />
                <ServiceField name="localDate" label={t("localDate")} type="date" checks="endTime" />
                <ServiceHoursFields />
                <ServicePlanField
                    availableMinistries={availableMinistries}
                    initialPlan={service.ministries}
                    seriesOverrides={service.seriesOverrides}
                    mode="service"
                />
                <FormDialogFooter submitLabel={t("save")} failure={failureOf(form)} />
                <DraftDiscardConfirmation confirmation={confirmation} />
            </form>
        </FormProvider>
    );
}
