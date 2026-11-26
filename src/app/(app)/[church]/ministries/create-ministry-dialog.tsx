"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CheckIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
    type CreateMinistryFormValues,
    type CreateMinistryInput,
    DEFAULT_MINISTRY_ICON,
    MINISTRY_COLORS,
    MINISTRY_ICONS,
    type MinistryColor,
    createMinistrySchema,
} from "@/features/ministries/schemas";
import { cn } from "@/lib/utils";
import { createMinistryAction } from "./actions";
import { MINISTRY_COLOR_CLASSES, MINISTRY_ICON_COMPONENTS } from "./ministry-appearance";

// Radio inputs stay native (keyboard and screen readers for free): transparent, over the whole option they pick
const optionClass =
    "relative grid cursor-pointer place-items-center rounded-lg border-2 border-transparent has-checked:border-primary has-focus-visible:ring-3 has-focus-visible:ring-ring/50";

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
    const [open, setOpen] = useState(false);

    const schema = useMemo(() => createMinistrySchema(tValidation), [tValidation]);
    const defaultValues = { name: "", description: "", icon: DEFAULT_MINISTRY_ICON, color: suggestedColor };
    const form = useForm<CreateMinistryFormValues, unknown, CreateMinistryInput>({ resolver: zodResolver(schema), defaultValues });
    // The icons are previewed in the colour picked
    const color = useWatch({ control: form.control, name: "color" }) ?? suggestedColor;

    function handleOpenChange(next: boolean) {
        setOpen(next);
        if (next) form.reset(defaultValues);
    }

    async function onSubmit(values: CreateMinistryInput) {
        const result = await createMinistryAction(churchId, values);
        if (!result.ok) return void toast.error(result.error);
        toast.success(t("created", { name: values.name }));
        setOpen(false);
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger render={<Button />}>
                <PlusIcon /> {label}
            </DialogTrigger>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
                <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="grid gap-4">
                    <DialogHeader>
                        <DialogTitle>{t("new")}</DialogTitle>
                        <DialogDescription>{t("newDescription")}</DialogDescription>
                    </DialogHeader>
                    <FieldGroup>
                        <Controller
                            name="name"
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor="ministry-name">{t("name")}</FieldLabel>
                                    <Input {...field} id="ministry-name" autoComplete="off" aria-invalid={fieldState.invalid} />
                                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                </Field>
                            )}
                        />
                        <Controller
                            name="description"
                            control={form.control}
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor="ministry-description">{t("descriptionLabel")}</FieldLabel>
                                    <Textarea
                                        {...field}
                                        value={field.value ?? ""}
                                        id="ministry-description"
                                        rows={2}
                                        aria-invalid={fieldState.invalid}
                                    />
                                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                </Field>
                            )}
                        />
                        <Controller
                            name="color"
                            control={form.control}
                            render={({ field }) => (
                                <FieldSet>
                                    <FieldLegend variant="label">{t("color")}</FieldLegend>
                                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                                        {MINISTRY_COLORS.map((color) => (
                                            <label key={color} className={cn(optionClass, "justify-items-start p-1")}>
                                                <input
                                                    type="radio"
                                                    name={field.name}
                                                    value={color}
                                                    checked={field.value === color}
                                                    onChange={() => field.onChange(color)}
                                                    className="absolute inset-0 cursor-pointer opacity-0"
                                                />
                                                <span className="flex items-center gap-2 text-sm">
                                                    <span
                                                        aria-hidden
                                                        className={cn(
                                                            "grid size-6 place-items-center rounded-full ring-2 ring-current ring-inset",
                                                            MINISTRY_COLOR_CLASSES[color],
                                                        )}>
                                                        {field.value === color && <CheckIcon className="size-4" />}
                                                    </span>
                                                    {t(`colors.${color}`)}
                                                </span>
                                            </label>
                                        ))}
                                    </div>
                                </FieldSet>
                            )}
                        />
                        <Controller
                            name="icon"
                            control={form.control}
                            render={({ field }) => (
                                <FieldSet>
                                    <FieldLegend variant="label">{t("icon")}</FieldLegend>
                                    <div className="grid grid-cols-6 gap-2 sm:grid-cols-8">
                                        {MINISTRY_ICONS.map((icon) => {
                                            const Icon = MINISTRY_ICON_COMPONENTS[icon];
                                            return (
                                                <label key={icon} className={optionClass}>
                                                    <input
                                                        type="radio"
                                                        name={field.name}
                                                        value={icon}
                                                        checked={field.value === icon}
                                                        onChange={() => field.onChange(icon)}
                                                        aria-label={t(`icons.${icon}`)}
                                                        className="absolute inset-0 cursor-pointer opacity-0"
                                                    />
                                                    <span
                                                        title={t(`icons.${icon}`)}
                                                        className={cn(
                                                            "grid size-10 place-items-center rounded-lg",
                                                            MINISTRY_COLOR_CLASSES[color],
                                                        )}>
                                                        <Icon aria-hidden className="size-5" />
                                                    </span>
                                                </label>
                                            );
                                        })}
                                    </div>
                                </FieldSet>
                            )}
                        />
                    </FieldGroup>
                    <DialogFooter>
                        <Button type="submit" disabled={form.formState.isSubmitting}>
                            {form.formState.isSubmitting ? t("creating") : t("create")}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
