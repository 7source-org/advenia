"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CONFIRMATION_DEADLINE_MAX_DAYS, confirmationDeadlineInputSchema } from "@/features/churches/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { applyRefusal, failureOf } from "@/lib/form-refusal";
import { updateConfirmationDeadlineAction } from "./actions";

const DEFAULT_DEADLINE_DAYS = 2;

type FormValues = {
    enabled: boolean;
    days: number | null;
};

const deadlineFormSchema = (t: ReturnType<typeof useTranslations<"Validation">>) =>
    z
        .object({
            enabled: z.boolean(),
            days: z.number().nullable(),
        })
        .superRefine((values, ctx) => {
            if (!values.enabled) return;
            const parsed = confirmationDeadlineInputSchema(t).safeParse(values.days);
            if (!parsed.success || parsed.data === null) {
                ctx.addIssue({
                    code: "custom",
                    path: ["days"],
                    message: parsed.success
                        ? t("confirmationDeadlineDaysInvalid")
                        : (parsed.error.issues[0]?.message ?? t("confirmationDeadlineDaysInvalid")),
                });
            }
        });

export function ChurchConfirmationDeadlineSettings({
    churchId,
    version,
    initial,
    canEdit,
}: {
    churchId: string;
    version: string;
    initial: number | null;
    canEdit: boolean;
}) {
    const t = useTranslations("ChurchSettings");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const router = useRouter();
    const form = useForm<FormValues>({
        resolver: zodResolver(deadlineFormSchema(validation)),
        defaultValues: { enabled: initial !== null, days: initial ?? DEFAULT_DEADLINE_DAYS },
    });
    const enabled = useWatch({ control: form.control, name: "enabled" });
    const days = useWatch({ control: form.control, name: "days" });
    const isDirty = (enabled ? days : null) !== initial;

    async function submit(values: FormValues) {
        const result = await call(updateConfirmationDeadlineAction, churchId, values.enabled ? values.days : null, version);
        if (!result.ok) return applyRefusal(form, result);
        toast.success(t("confirmationDeadlineSaved"));
        router.refresh();
    }

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("confirmationDeadlineTitle")}</CardTitle>
                <CardDescription>{t("confirmationDeadlineDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
                {canEdit ? (
                    <form method="post" onSubmit={form.handleSubmit(submit)} noValidate className="flex flex-col gap-4">
                        <Controller
                            name="enabled"
                            control={form.control}
                            render={({ field }) => (
                                <div className="flex items-center gap-2">
                                    <Checkbox
                                        id="confirmation-deadline-enabled"
                                        aria-labelledby="confirmation-deadline-enabled-label"
                                        checked={field.value}
                                        disabled={form.formState.isSubmitting}
                                        onCheckedChange={(checked) => {
                                            const next = checked === true;
                                            field.onChange(next);
                                            if (next && form.getValues("days") === null) {
                                                form.setValue("days", DEFAULT_DEADLINE_DAYS);
                                            }
                                            form.clearErrors("days");
                                        }}
                                    />
                                    <Label id="confirmation-deadline-enabled-label" htmlFor="confirmation-deadline-enabled">
                                        {t("confirmationDeadlineEnable")}
                                    </Label>
                                </div>
                            )}
                        />
                        {enabled && (
                            <Controller
                                name="days"
                                control={form.control}
                                render={({ field, fieldState }) => (
                                    <Field className="max-w-xs" data-invalid={fieldState.invalid}>
                                        <FieldLabel htmlFor="confirmation-deadline-days">{t("confirmationDeadlineDaysLabel")}</FieldLabel>
                                        <Input
                                            id="confirmation-deadline-days"
                                            name={field.name}
                                            ref={field.ref}
                                            type="number"
                                            min={1}
                                            max={CONFIRMATION_DEADLINE_MAX_DAYS}
                                            step={1}
                                            value={field.value === null || Number.isNaN(field.value) ? "" : String(field.value)}
                                            onBlur={field.onBlur}
                                            onChange={(event) => {
                                                const raw = event.target.value;
                                                field.onChange(raw === "" ? null : Number(raw));
                                            }}
                                            aria-invalid={fieldState.invalid}
                                        />
                                        <FieldError errors={[fieldState.error]} />
                                    </Field>
                                )}
                            />
                        )}
                        <p className="text-sm text-muted-foreground">{t("confirmationDeadlineHint")}</p>
                        <ActionFailure failure={failureOf(form)} />
                        <div>
                            <PendingButton
                                type="submit"
                                pending={form.formState.isSubmitting}
                                pendingLabel={t("saving")}
                                disabled={!isDirty}>
                                {t("confirmationDeadlineSave")}
                            </PendingButton>
                        </div>
                    </form>
                ) : (
                    <div className="space-y-2 text-sm">
                        <p className="font-medium">
                            {initial === null
                                ? t("confirmationDeadlineDisabled")
                                : t("confirmationDeadlineReadOnlyValue", { count: initial })}
                        </p>
                        <p className="text-muted-foreground">{t("confirmationDeadlineHint")}</p>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
