"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type CreateServiceInput, createServiceSchema } from "@/features/services/schemas";
import { createServiceAction, updateServiceAction } from "./actions";

export function ServiceDialog({
    churchId,
    href,
    month,
    timeZone,
    service,
}: {
    churchId: string;
    href: string;
    month: string;
    timeZone: string;
    service?: CreateServiceInput & { id: string; version: string };
}) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const [open, setOpen] = useState(false);
    const id = useId();
    const router = useRouter();
    const form = useForm<CreateServiceInput>({
        resolver: zodResolver(createServiceSchema(validation)),
        defaultValues: { name: "", localDate: "", startTime: "", endTime: "", endsNextDay: false },
    });

    async function submit(values: CreateServiceInput) {
        const result = service
            ? await updateServiceAction(churchId, service.id, values, service.version)
            : await createServiceAction(churchId, values);
        if (!result.ok) return void toast.error(result.error);
        toast.success(t(service ? "updated" : "created"));
        setOpen(false);
        const createdMonth = result.data.slice(0, 7);
        if (createdMonth !== month) router.push(`${href}?month=${createdMonth}`);
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                setOpen(next);
                if (next)
                    form.reset(
                        service && {
                            name: service.name,
                            localDate: service.localDate,
                            startTime: service.startTime,
                            endTime: service.endTime,
                            endsNextDay: service.endsNextDay,
                        },
                    );
            }}>
            <DialogTrigger render={<Button variant={service ? "outline" : "default"} />}>
                {!service && <PlusIcon />}
                {t(service ? "edit" : "new")}
            </DialogTrigger>
            <DialogContent>
                <form onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{service ? t("editTitle", { name: service.name }) : t("new")}</DialogTitle>
                        <DialogDescription>{t("createDescription", { timeZone })}</DialogDescription>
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
                                    <Field data-invalid={!!error}>
                                        <FieldLabel htmlFor={fieldId}>{t(name)}</FieldLabel>
                                        <Input
                                            id={fieldId}
                                            type={type}
                                            {...field}
                                            value={field.value}
                                            onChange={(event) => field.onChange(event.target.value)}
                                            aria-invalid={!!error}
                                            aria-describedby={error ? `${fieldId}-error` : undefined}
                                        />
                                        <FieldError id={`${fieldId}-error`} errors={[error]} />
                                    </Field>
                                )}
                            />
                        );
                    })}
                    <Controller
                        name="endsNextDay"
                        control={form.control}
                        render={({ field }) => (
                            <Field orientation="horizontal">
                                <Checkbox
                                    id={`${id}-next-day`}
                                    aria-labelledby={`${id}-next-day-label`}
                                    checked={field.value}
                                    onCheckedChange={field.onChange}
                                />
                                <FieldLabel id={`${id}-next-day-label`} htmlFor={`${id}-next-day`}>
                                    {t("endsNextDay")}
                                </FieldLabel>
                            </Field>
                        )}
                    />
                    <DialogFooter>
                        <Button type="submit" disabled={form.formState.isSubmitting}>
                            {t(service ? "save" : "create")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
