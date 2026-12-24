"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type CreatePositionInput, createPositionSchema } from "@/features/positions/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { savePositionAction } from "./position-actions";

type Props = {
    churchId: string;
    ministryId: string;
    current?: CreatePositionInput & { id: string; version: string };
};

export function PositionDialog({ churchId, ministryId, current }: Props) {
    const t = useTranslations("Positions");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const [open, setOpen] = useState(false);
    const [version, setVersion] = useState<string>();
    const id = useId();
    const form = useForm<CreatePositionInput>({
        resolver: zodResolver(createPositionSchema(validation)),
        defaultValues: { name: "", defaultCoverage: 1 },
    });

    function handleOpenChange(next: boolean) {
        setOpen(next);
        if (next) {
            form.reset({ name: current?.name ?? "", defaultCoverage: current?.defaultCoverage ?? 1 });
            setVersion(current?.version);
        }
    }

    async function submit(input: CreatePositionInput) {
        const result = await call(
            savePositionAction,
            churchId,
            ministryId,
            input,
            current && version ? { id: current.id, version } : undefined,
        );
        if (!result.ok) return applyRefusal(form, result, { POSITION_NAME_TAKEN: "name" });
        toast.success(t(current ? "updated" : "created"));
        setOpen(false);
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger render={<Button size={current ? "sm" : "default"} variant={current ? "outline" : "default"} />}>
                {current ? t("edit") : t("new")}
            </DialogTrigger>
            <DialogContent>
                <form method="post" onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t(current ? "edit" : "new")}</DialogTitle>
                        <DialogDescription>{t("formDescription")}</DialogDescription>
                    </DialogHeader>
                    {(["name", "defaultCoverage"] as const).map((name) => {
                        const numeric = name === "defaultCoverage";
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
                                            type={numeric ? "number" : "text"}
                                            {...field}
                                            autoComplete="off"
                                            inputMode={numeric ? "numeric" : undefined}
                                            min={numeric ? 1 : undefined}
                                            value={Number.isNaN(field.value) ? "" : field.value}
                                            onChange={(event) => field.onChange(numeric ? event.target.valueAsNumber : event.target.value)}
                                            aria-invalid={!!error}
                                        />
                                        <FieldError errors={[error]} />
                                    </Field>
                                )}
                            />
                        );
                    })}
                    <ActionFailure failure={failureOf(form)} />
                    <DialogFooter>
                        <Button type="submit" disabled={form.formState.isSubmitting}>
                            {t(current ? "save" : "create")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
