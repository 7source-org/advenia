"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type ResolveServiceTimeInput, type Service, resolveServiceTimeSchema } from "@/features/services/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { resolveServiceTimeAction } from "./actions";

type Props = {
    churchId: string;
    service: Pick<Service, "id" | "name" | "timeZone" | "pendingTimes"> & { version: string };
};

export function ResolveTimeDialog({ churchId, service }: Props) {
    const t = useTranslations("Services");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const id = useId();
    const [open, setOpen] = useState(false);
    const [version, setVersion] = useState(service.version);
    const form = useForm<ResolveServiceTimeInput>({ resolver: zodResolver(resolveServiceTimeSchema(validation)), defaultValues: {} });
    const [start, end] = useWatch({ control: form.control, name: ["start", "end"] });

    function handleOpenChange(next: boolean) {
        setOpen(next);
        if (next) {
            form.reset();
            setVersion(service.version);
        }
    }

    async function submit(input: ResolveServiceTimeInput) {
        const result = await call(resolveServiceTimeAction, churchId, service.id, input, version);
        if (!result.ok) return applyRefusal(form, result, { INVALID_SERVICE_INTERVAL: "end" });
        toast.success(t(result.data === "resolved" ? "timeResolved" : "timeSaved"));
        setOpen(false);
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger render={<Button size="sm" variant="outline" />}>{t("resolveTime")}</DialogTrigger>
            <DialogContent>
                <form method="post" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t("resolveTitle", { name: service.name })}</DialogTitle>
                        <DialogDescription>{t("resolveDescription", { timeZone: service.timeZone })}</DialogDescription>
                    </DialogHeader>
                    {(["start", "end"] as const).map((endpoint) => {
                        const pending = service.pendingTimes[endpoint];
                        if (!pending) return null;
                        const fieldId = `${id}-${endpoint}`;
                        const label = t(endpoint === "start" ? "startTime" : "endTime");
                        return (
                            <Controller
                                key={endpoint}
                                name={endpoint}
                                control={form.control}
                                render={({ field, fieldState }) =>
                                    pending.reason !== "repeated" ? (
                                        <Field data-invalid={fieldState.invalid}>
                                            <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
                                            <Input
                                                id={fieldId}
                                                type="time"
                                                value={field.value?.kind === "time" ? field.value.time : ""}
                                                ref={field.ref}
                                                aria-invalid={fieldState.invalid}
                                                onChange={(event) =>
                                                    field.onChange(event.target.value ? { kind: "time", time: event.target.value } : null)
                                                }
                                            />
                                            <FieldError errors={[fieldState.error]} />
                                        </Field>
                                    ) : (
                                        <FieldSet className="gap-2">
                                            <FieldLegend>{label}</FieldLegend>
                                            {pending.offsets.map((offset) => (
                                                <label key={offset} className="flex items-center gap-2 text-sm">
                                                    <input
                                                        type="radio"
                                                        name={fieldId}
                                                        className="accent-primary"
                                                        checked={field.value?.kind === "offset" && field.value.offset === offset}
                                                        onChange={() => field.onChange({ kind: "offset", offset })}
                                                    />
                                                    {t("offset", { offset: offset.replace("-", "−") })}
                                                </label>
                                            ))}
                                        </FieldSet>
                                    )
                                }
                            />
                        );
                    })}
                    <ActionFailure failure={failureOf(form)} />
                    <DialogFooter>
                        <Button type="submit" disabled={form.formState.isSubmitting || (!start && !end)}>
                            {t("saveTime")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
