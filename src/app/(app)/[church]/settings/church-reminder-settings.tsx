"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { REMINDER_DAYS_MAX, REMINDER_DAYS_MAX_COUNT, reminderDaysInputSchema } from "@/features/churches/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { useServerAction } from "@/hooks/use-server-action";
import { failureOf } from "@/lib/form-refusal";
import { updateReminderDaysAction } from "./actions";

const SLOTS = Array.from({ length: REMINDER_DAYS_MAX_COUNT }, (_, index) => index);

type FormValues = { days: string[] };

/** The days entered (blank slots left out), as numbers. */
const enteredDays = (days: readonly string[]) => days.filter((value) => value.trim() !== "").map(Number);

const valuesOf = (days: readonly number[]): FormValues => ({ days: SLOTS.map((index) => days[index]?.toString() ?? "") });

/** First slot that fails validation (out of range, non-integer, or duplicate), or 0. */
function firstInvalidSlot(days: readonly string[]) {
    const seen = new Set<number>();
    for (let index = 0; index < days.length; index++) {
        const raw = days[index]?.trim() ?? "";
        if (raw === "") continue;
        const parsed = Number(raw);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > REMINDER_DAYS_MAX || seen.has(parsed)) return index;
        seen.add(parsed);
    }
    return 0;
}

const reminderFormSchema = (t: ReturnType<typeof useTranslations<"Validation">>) =>
    z.object({ days: z.array(z.string()) }).superRefine(({ days }, ctx) => {
        const parsed = reminderDaysInputSchema(t).safeParse(enteredDays(days));
        if (!parsed.success) {
            ctx.addIssue({
                code: "custom",
                path: ["days", firstInvalidSlot(days)],
                message: parsed.error.issues[0]?.message ?? t("reminderDaysInvalid"),
            });
        }
    });

/** The Church's reminder days: up to three, each a number of days before the Service; all empty turns reminders off. */
export function ChurchReminderSettings({ churchId, version, initial }: { churchId: string; version: string; initial: number[] }) {
    const t = useTranslations("ChurchSettings");
    const common = useTranslations("Common");
    const validation = useTranslations("Validation");
    const call = useServerAction();
    const form = useForm<FormValues>({
        resolver: zodResolver(reminderFormSchema(validation)),
        defaultValues: valuesOf(initial),
    });
    const days = useWatch({ control: form.control, name: "days" });
    const isDirty =
        enteredDays(days)
            .toSorted((a, b) => b - a)
            .join(",") !== initial.join(",");
    const pending = form.formState.isSubmitting;
    const daysError = form.formState.errors.days;
    const message =
        daysError?.root?.message ??
        daysError?.message ??
        (Array.isArray(daysError) ? daysError.find((entry) => entry?.message)?.message : undefined);
    const error = message ? { message } : undefined;

    const page = usePageForm(form, { id: churchId, values: valuesOf(initial), version }, { focus: "days.0", dirty: isDirty });

    async function submit(values: FormValues) {
        if (!isDirty) {
            toast.success(common("unchanged"));
            return;
        }
        const result = await page.save(
            (version) => call(updateReminderDaysAction, churchId, enteredDays(values.days), version),
            ({ days, version }) => ({ values: valuesOf(days), version }),
        );
        if (result.ok) toast.success(t("reminderDaysSaved"));
    }

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>{t("reminderDaysTitle")}</CardTitle>
                <CardDescription>{t("reminderDaysDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
                <form method="post" onSubmit={form.handleSubmit(submit)} noValidate className="flex flex-col gap-4">
                    <Field data-invalid={error !== undefined}>
                        <div className="flex flex-wrap gap-3">
                            {SLOTS.map((index) => (
                                <div key={index} className="flex w-32 flex-col gap-1.5">
                                    <FieldLabel htmlFor={`reminder-days-${index}`}>
                                        {t("reminderDaysLabel", { number: index + 1 })}
                                    </FieldLabel>
                                    <Controller
                                        name={`days.${index}`}
                                        control={form.control}
                                        render={({ field }) => (
                                            <Input
                                                id={`reminder-days-${index}`}
                                                name={field.name}
                                                ref={field.ref}
                                                type="number"
                                                min={1}
                                                max={REMINDER_DAYS_MAX}
                                                step={1}
                                                value={field.value}
                                                onChange={field.onChange}
                                                onBlur={field.onBlur}
                                                aria-invalid={error !== undefined}
                                                aria-describedby="reminder-days-hint"
                                            />
                                        )}
                                    />
                                </div>
                            ))}
                        </div>
                        <FieldError errors={[error]} />
                    </Field>
                    <p id="reminder-days-hint" className="text-sm text-muted-foreground">
                        {t("reminderDaysHint")}
                    </p>
                    <ActionFailure failure={failureOf(form)} current={page.current} />
                    <div>
                        <PendingButton type="submit" pending={pending} pendingLabel={t("saving")}>
                            {t("reminderDaysSave")}
                        </PendingButton>
                    </div>
                    {page.question}
                </form>
            </CardContent>
        </Card>
    );
}
