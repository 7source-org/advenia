"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import {
    type CreateServiceInput,
    type SelectableServiceMinistry,
    type ServicePlanMinistry,
    type UpdateServiceInput,
    createServiceSchema,
} from "@/features/services/schemas";
import { createServiceAction, updateServiceAction } from "./actions";
import { DraftDiscardConfirmation, useDraftDiscardConfirmation } from "./draft-discard-confirmation";
import { ServiceInput, ServiceNextDay } from "./service-fields";
import { ServicePlanEditor, planToInput, samePlanInput } from "./service-plan-editor";

export function ServiceDialog({
    churchId,
    href,
    month,
    timeZone,
    availableMinistries,
    service,
}: {
    churchId: string;
    href: string;
    month: string;
    timeZone: string;
    availableMinistries: readonly SelectableServiceMinistry[];
    service?: Omit<CreateServiceInput, "ministries"> & {
        id: string;
        version: string;
        seriesId: string | null;
        ministries: readonly ServicePlanMinistry[];
        seriesOverrides?: Readonly<Record<string, number>>;
    };
}) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const [open, setOpen] = useState(false);
    const confirmation = useDraftDiscardConfirmation();
    const id = useId();
    const router = useRouter();
    const initialPlan = service ? planToInput(service.ministries) : [];
    const form = useForm<CreateServiceInput>({
        resolver: zodResolver(createServiceSchema(validation)),
        defaultValues: { name: "", localDate: "", startTime: "", endTime: "", endsNextDay: false, ministries: [] },
    });

    async function submit(values: CreateServiceInput, discardDraftIds?: string[]) {
        let result;
        if (service) {
            const payload: UpdateServiceInput = {};
            if (values.name !== service.name) payload.name = values.name;
            if (values.localDate !== service.localDate) payload.localDate = values.localDate;
            if (values.startTime !== service.startTime) payload.startTime = values.startTime;
            if (values.endTime !== service.endTime) payload.endTime = values.endTime;
            if (values.endsNextDay !== service.endsNextDay) payload.endsNextDay = values.endsNextDay;
            if (!samePlanInput(values.ministries ?? [], initialPlan)) payload.ministries = values.ministries ?? [];
            if (Object.keys(payload).length === 0) payload.name = values.name;
            if (discardDraftIds) payload.discardDraftIds = discardDraftIds;
            result = await updateServiceAction(churchId, service.id, payload, service.version);
        } else {
            result = await createServiceAction(churchId, values);
        }
        if (confirmation.requireConfirmation(result, (ids) => submit(values, ids))) return;
        if (!result.ok) return void toast.error(result.error);
        toast.success(t(service ? "updated" : "created"));
        setOpen(false);
        const savedMonth = result.data.slice(0, 7);
        if (savedMonth !== month) router.push(`${href}?month=${savedMonth}`);
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                setOpen(next);
                if (next)
                    form.reset(
                        service
                            ? {
                                  name: service.name,
                                  localDate: service.localDate,
                                  startTime: service.startTime,
                                  endTime: service.endTime,
                                  endsNextDay: service.endsNextDay,
                                  ministries: planToInput(service.ministries),
                              }
                            : { name: "", localDate: "", startTime: "", endTime: "", endsNextDay: false, ministries: [] },
                    );
            }}>
            <DialogTrigger render={<Button variant={service ? "outline" : "default"} />}>
                {!service && <PlusIcon />}
                {t(service ? "edit" : "new")}
            </DialogTrigger>
            <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
                <form method="post" onSubmit={form.handleSubmit((values) => submit(values))} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{service ? t("editTitle", { name: service.name }) : t("new")}</DialogTitle>
                        <DialogDescription>
                            {t(service?.seriesId ? "editOccurrenceDescription" : "createDescription", { timeZone })}
                        </DialogDescription>
                    </DialogHeader>
                    {(
                        [
                            ["name", "text"],
                            ["localDate", "date"],
                            ["startTime", "time"],
                            ["endTime", "time"],
                        ] as const
                    ).map(([name, type]) => {
                        const fieldId = `${id}-${name}`;
                        return (
                            <Controller
                                key={name}
                                name={name}
                                control={form.control}
                                render={({ field, fieldState: { error } }) => (
                                    <ServiceInput {...field} id={fieldId} label={t(name)} error={error} type={type} />
                                )}
                            />
                        );
                    })}
                    <Controller
                        name="endsNextDay"
                        control={form.control}
                        render={({ field }) => (
                            <ServiceNextDay id={`${id}-next-day`} checked={field.value} onCheckedChange={field.onChange} />
                        )}
                    />
                    <Controller
                        name="ministries"
                        control={form.control}
                        render={({ field }) => (
                            <ServicePlanEditor
                                ref={field.ref}
                                id={`${id}-plan`}
                                availableMinistries={availableMinistries}
                                value={field.value ?? []}
                                onChange={field.onChange}
                                initialPlan={service?.ministries}
                                seriesOverrides={service?.seriesOverrides}
                                mode="service"
                                errors={form.formState.errors.ministries}
                            />
                        )}
                    />
                    <DialogFooter>
                        <Button type="submit" disabled={form.formState.isSubmitting}>
                            {t(service ? "save" : "create")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
            <DraftDiscardConfirmation confirmation={confirmation} />
        </Dialog>
    );
}
