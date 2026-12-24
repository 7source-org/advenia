"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import {
    type CreateMinistryFormValues,
    type CreateMinistryInput,
    DEFAULT_MINISTRY_ICON,
    type MinistryColor,
    createMinistrySchema,
} from "@/features/ministries/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { createMinistryAction } from "./actions";
import { MinistryFormFields } from "./ministry-form-fields";

type CreateMinistryDialogProps = {
    churchId: string;
    /** The colour the service would give it (the first one the Church doesn't use yet) */
    suggestedColor: MinistryColor;
    label: string;
};

/** "New Ministry": a name, an optional description, an icon from the curated set and a colour from the palette. */
export function CreateMinistryDialog({ churchId, suggestedColor, label }: CreateMinistryDialogProps) {
    const t = useTranslations("Ministries");
    const tValidation = useTranslations("Validation");
    const call = useServerAction();
    const [open, setOpen] = useState(false);

    const schema = useMemo(() => createMinistrySchema(tValidation), [tValidation]);
    const defaultValues = { name: "", description: "", icon: DEFAULT_MINISTRY_ICON, color: suggestedColor };
    const form = useForm<CreateMinistryFormValues, unknown, CreateMinistryInput>({ resolver: zodResolver(schema), defaultValues });

    function handleOpenChange(next: boolean) {
        setOpen(next);
        if (next) form.reset(defaultValues);
    }

    async function onSubmit(values: CreateMinistryInput) {
        const result = await call(createMinistryAction, churchId, values);
        if (!result.ok) return applyRefusal(form, result, { MINISTRY_NAME_TAKEN: "name" });
        toast.success(t("created", { name: values.name }));
        setOpen(false);
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger render={<Button />}>
                <PlusIcon /> {label}
            </DialogTrigger>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
                <FormProvider {...form}>
                    <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
                        <DialogHeader>
                            <DialogTitle>{t("new")}</DialogTitle>
                            <DialogDescription>{t("newDescription")}</DialogDescription>
                        </DialogHeader>
                        <MinistryFormFields fallbackColor={suggestedColor} />
                        <ActionFailure failure={failureOf(form)} />
                        <DialogFooter>
                            <PendingButton type="submit" pending={form.formState.isSubmitting} pendingLabel={t("creating")}>
                                {t("create")}
                            </PendingButton>
                        </DialogFooter>
                    </form>
                </FormProvider>
            </DialogContent>
        </Dialog>
    );
}
