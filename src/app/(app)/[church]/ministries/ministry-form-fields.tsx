"use client";

import { CheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Controller, useFormContext, useWatch } from "react-hook-form";
import { Field, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MINISTRY_COLORS, MINISTRY_ICONS, type MinistryColor, type MinistryIcon } from "@/features/ministries/schemas";
import { cn } from "@/lib/utils";
import { MINISTRY_COLOR_CLASSES, MINISTRY_ICON_COMPONENTS } from "./ministry-appearance";

// Radio inputs stay native (keyboard and screen readers for free): transparent, over the whole option they pick
const optionClass =
    "relative grid cursor-pointer place-items-center rounded-lg border-2 border-transparent has-checked:border-primary has-focus-visible:ring-3 has-focus-visible:ring-ring/50";

/** What the create and edit forms hold */
type MinistryFieldValues = { name?: string; description?: string | null; icon?: MinistryIcon; color?: MinistryColor };

/** A Ministry's fields, inside a react-hook-form `FormProvider`: name, description, colour and icon pickers. */
export function MinistryFormFields({ fallbackColor }: { fallbackColor: MinistryColor }) {
    const t = useTranslations("Ministries");
    const { control } = useFormContext<MinistryFieldValues>();
    // The icons are previewed in the colour picked
    const color = useWatch({ control, name: "color" }) ?? fallbackColor;

    return (
        <FieldGroup>
            <Controller
                name="name"
                control={control}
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
                control={control}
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
                control={control}
                render={({ field }) => (
                    <FieldSet>
                        <FieldLegend variant="label">{t("color")}</FieldLegend>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                            {MINISTRY_COLORS.map((color) => (
                                <label key={color} className={cn(optionClass, "justify-items-start p-2")}>
                                    <input
                                        type="radio"
                                        name={field.name}
                                        value={color}
                                        checked={field.value === color}
                                        onChange={() => field.onChange(color)}
                                        className="absolute inset-0 cursor-pointer opacity-0"
                                    />
                                    <span className="flex items-center gap-2 text-base">
                                        <span
                                            aria-hidden
                                            className={cn(
                                                "grid size-6 shrink-0 place-items-center rounded-full ring-2 ring-current ring-inset",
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
                control={control}
                render={({ field }) => (
                    <FieldSet>
                        <FieldLegend variant="label">{t("icon")}</FieldLegend>
                        <div className="grid grid-cols-5 gap-2 sm:grid-cols-7">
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
                                            className={cn("grid size-11 place-items-center rounded-lg", MINISTRY_COLOR_CLASSES[color])}>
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
    );
}
