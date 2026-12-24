"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormDialogFooter } from "@/components/form-dialog";
import { clocksGoBackOn } from "@/features/services/clock-change";
import { type CreateServiceInput, serviceFormSchema } from "@/features/services/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { createServiceAction } from "./actions";
import type { CreateServiceFormProps } from "./service-dialog";
import { SERVICE_FIELD_OF_CODE, ServiceField, ServiceHoursFields } from "./service-fields";
import { ServicePlanField } from "./service-plan-editor";
import { useServiceDialogForm } from "./use-service-dialog-form";

const empty: CreateServiceInput = { name: "", localDate: "", startTime: "", endTime: "", endsNextDay: false, ministries: [] };

export function CreateServiceForm({ churchId, href, month, timeZone, availableMinistries }: CreateServiceFormProps) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const router = useRouter();
    const [resolver] = useState(() => zodResolver(serviceFormSchema(validation, (date) => clocksGoBackOn(date, timeZone))));
    const form = useForm<CreateServiceInput>({ resolver, defaultValues: empty });
    const { close } = useServiceDialogForm(form, empty);

    async function save(values: CreateServiceInput) {
        const result = await call(createServiceAction, churchId, values);
        if (!result.ok) return applyRefusal(form, result, SERVICE_FIELD_OF_CODE);
        toast.success(t("created"));
        close();
        const savedMonth = result.data.slice(0, 7);
        if (savedMonth !== month) router.push(`${href}?month=${savedMonth}`);
    }

    return (
        <FormProvider {...form}>
            <form method="post" onSubmit={form.handleSubmit(save)} noValidate className="grid gap-4">
                <ServiceField name="name" label={t("name")} />
                <ServiceField name="localDate" label={t("localDate")} type="date" checks="endTime" />
                <ServiceHoursFields />
                <ServicePlanField availableMinistries={availableMinistries} mode="service" />
                <FormDialogFooter submitLabel={t("create")} failure={failureOf(form)} />
            </form>
        </FormProvider>
    );
}
