"use client";
import { useId } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Controller, useController, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ExchangeRates, type RateRow, rateRows, useExchangeRates } from "@/components/assistant/exchange-rates";
import { budget as budgetSchema, type Budget, type UsageSettings } from "@/features/assistant/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { failureOf } from "@/lib/form-refusal";
import type { SettingsCard } from "./settings-card";

/** The limits, and for the Instance its reporting currency and exchange rates */
export type BudgetSettings = { limits: Partial<Budget> } & Partial<Pick<UsageSettings, "currency" | "rates">>;

type Entered = { tokens: string; amount: string; alerts: string; suspend: boolean; currency: string; rates: RateRow[] };

const numberIn = (typed: string) => (typed.trim() ? Number(typed) : null);

/**
 * Monthly assistant limits: the Instance's (with its reporting currency and exchange rates), the caps of every Church,
 * or a Church's own, never above them (an empty field follows the Instance).
 */
export function BudgetForm({
    instance,
    ...card
}: SettingsCard<BudgetSettings> & {
    /** The Instance's limits, when a Church sets its own */
    instance?: Budget;
}) {
    const t = useTranslations("AssistantBudget");
    const errors = useTranslations("Errors");
    const format = useFormatter();
    const id = useId();
    const enteredFrom = ({ limits, currency = "", rates = {} }: BudgetSettings): Entered => ({
        tokens: limits.tokens?.toString() ?? "",
        amount: limits.amount?.toString() ?? "",
        alerts: (limits.alerts ?? []).join(", "),
        suspend: limits.suspend ?? false,
        currency,
        rates: rateRows(rates, format),
    });
    const form = useForm<Entered>({ defaultValues: enteredFrom(card.values) });
    const page = usePageForm(form, { ...card, values: enteredFrom(card.values) }, { focus: "tokens" });
    const { field: rows } = useController({ control: form.control, name: "rates" });
    const rates = useExchangeRates(rows.value, rows.onChange);

    async function submit(entered: Entered) {
        const parsed = budgetSchema.safeParse({
            tokens: numberIn(entered.tokens),
            amount: numberIn(entered.amount),
            alerts: entered.alerts
                .split(/[,;\s]+/)
                .filter(Boolean)
                .map(Number),
            suspend: entered.suspend,
        });
        if (!parsed.success) return void toast.error(errors("invalidData"));
        const change: BudgetSettings = { limits: parsed.data };
        if (!instance) {
            const read = rates.read();
            if (!read) return;
            Object.assign(change, { currency: entered.currency.trim().toUpperCase(), rates: read });
        }
        await page.save(
            (version) => card.onSave(change, version),
            ({ values, version }) => ({ values: enteredFrom(values), version }),
        );
    }

    const limit = (key: "tokens" | "amount") => (
        <Controller
            name={key}
            control={form.control}
            render={({ field }) => (
                <Field>
                    <FieldLabel htmlFor={id + key}>{t(key)}</FieldLabel>
                    <Input
                        {...field}
                        id={id + key}
                        type="number"
                        inputMode="decimal"
                        min={key === "tokens" ? 1 : 0.01}
                        step={key === "tokens" ? 1 : 0.01}
                        max={instance?.[key] ?? undefined}
                        aria-describedby={id + key + "-hint"}
                    />
                    <FieldDescription id={id + key + "-hint"}>
                        {instance && instance[key] !== null ? t("cap", { value: instance[key] }) : t("noLimit")}
                    </FieldDescription>
                </Field>
            )}
        />
    );
    return (
        <Card className="max-w-2xl">
            <CardHeader>
                <CardTitle role="heading" aria-level={2}>
                    {t("title")}
                </CardTitle>
                <CardDescription>{t(instance ? "churchDescription" : "instanceDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
                <form method="post" onSubmit={form.handleSubmit(submit)} className="space-y-4">
                    {!instance && (
                        <>
                            <Controller
                                name="currency"
                                control={form.control}
                                render={({ field }) => (
                                    <Field>
                                        <FieldLabel htmlFor={id + "currency"}>{t("currency")}</FieldLabel>
                                        <Input {...field} id={id + "currency"} required pattern="[A-Za-z]{3}" maxLength={3} />
                                    </Field>
                                )}
                            />
                            <ExchangeRates {...rates.fields} />
                        </>
                    )}
                    <div className="grid gap-3 sm:grid-cols-2">
                        {limit("tokens")}
                        {limit("amount")}
                    </div>
                    <Controller
                        name="alerts"
                        control={form.control}
                        render={({ field }) => (
                            <Field>
                                <FieldLabel htmlFor={id + "alerts"}>{t("alerts")}</FieldLabel>
                                <Input {...field} id={id + "alerts"} aria-describedby={id + "alerts-hint"} />
                                <FieldDescription id={id + "alerts-hint"}>
                                    {instance?.alerts.length
                                        ? t("instanceAlerts", { alerts: instance.alerts.join(", ") })
                                        : t("alertsHint")}
                                </FieldDescription>
                            </Field>
                        )}
                    />
                    <div className="flex items-center gap-2">
                        <Controller
                            name="suspend"
                            control={form.control}
                            render={({ field }) => (
                                <Checkbox
                                    id={id + "suspend"}
                                    ref={field.ref}
                                    checked={field.value}
                                    onCheckedChange={(checked) => field.onChange(checked === true)}
                                    onBlur={field.onBlur}
                                    aria-labelledby={id + "suspend-label"}
                                />
                            )}
                        />
                        <label id={id + "suspend-label"} htmlFor={id + "suspend"}>
                            {t("suspend")}
                        </label>
                    </div>
                    {instance?.suspend && <p className="text-sm text-muted-foreground">{t("instanceSuspends")}</p>}
                    <ActionFailure failure={failureOf(form)} current={page.current} />
                    <PendingButton type="submit" pending={form.formState.isSubmitting} className="hover:bg-primary hover:underline">
                        {t("save")}
                    </PendingButton>
                </form>
                {page.question}
            </CardContent>
        </Card>
    );
}
