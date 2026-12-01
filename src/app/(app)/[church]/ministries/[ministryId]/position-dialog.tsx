"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type CreatePositionInput, createPositionSchema } from "@/features/positions/schemas";
import { savePositionAction } from "./position-actions";

type Props = {
    churchId: string;
    ministryId: string;
    current?: CreatePositionInput & { id: string; version: string };
};

export function PositionDialog({ churchId, ministryId, current }: Props) {
    const t = useTranslations("Positions");
    const validation = useTranslations("Validation");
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
        const result = await savePositionAction(churchId, ministryId, input, current && version ? { id: current.id, version } : undefined);
        if (!result.ok) return void toast.error(result.error);
        toast.success(t(current ? "updated" : "created"));
        setOpen(false);
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger render={<Button size={current ? "sm" : "default"} variant={current ? "outline" : "default"} />}>
                {current ? t("edit") : t("new")}
            </DialogTrigger>
            <DialogContent>
                <form onSubmit={form.handleSubmit(submit)} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t(current ? "edit" : "new")}</DialogTitle>
                        <DialogDescription>{t("formDescription")}</DialogDescription>
                    </DialogHeader>
                    {(["name", "defaultCoverage"] as const).map((name) => {
                        const error = form.formState.errors[name];
                        const fieldId = `${id}-${name}`;
                        const numeric = name === "defaultCoverage";
                        return (
                            <Field key={name} data-invalid={!!error}>
                                <FieldLabel htmlFor={fieldId}>{t(name)}</FieldLabel>
                                <Input
                                    id={fieldId}
                                    type={numeric ? "number" : "text"}
                                    min={numeric ? 1 : undefined}
                                    aria-invalid={!!error}
                                    aria-describedby={error ? `${fieldId}-error` : undefined}
                                    {...form.register(name, { valueAsNumber: numeric })}
                                />
                                <FieldError id={`${fieldId}-error`} errors={[error]} />
                            </Field>
                        );
                    })}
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
