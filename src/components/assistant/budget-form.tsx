"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { type FieldErrors, useController, useForm } from "react-hook-form";
import { z } from "zod";
import { ActionFailure } from "@/components/action-failure";
import { PendingButton } from "@/components/pending-button";
import { SettingField, SettingSwitch } from "@/components/setting-field";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ExchangeRates, type RateRow, rateRows, useExchangeRates } from "@/components/assistant/exchange-rates";
import { budget as budgetSchema, type Budget, currencyCode, type UsageSettings } from "@/features/assistant/schemas";
import { usePageForm } from "@/hooks/use-page-form";
import { failureOf } from "@/lib/form-refusal";
import { numberAsTyped, optionalNumberText } from "@/lib/number-text";
import type { SettingsCard } from "./settings-card";

/** The limits, and for the Instance its reporting currency and exchange rates */
export type BudgetSettings = { limits: Partial<Budget> } & Partial<Pick<UsageSettings, "currency" | "rates">>;

type Entered = { tokens: string; amount: string; alerts: string; suspend: boolean; currency: string; rates: RateRow[] };

/** The Instance's caps bound a Church's limits, and only the Instance has a currency. The rates have a reading of their own. */
function budgetForm(
    instance: Budget | undefined,
    t: ReturnType<typeof useTranslations<"AssistantBudget">>,
    validation: ReturnType<typeof useTranslations<"Validation">>,
) {
    const { alerts } = budgetSchema.shape;
    return z.object({
        currency: z
            .string()
            .trim()
            .toUpperCase()
            .refine((code) => !!instance || currencyCode.safeParse(code).success, t("rateCodeInvalid")),
        tokens: optionalNumberText(validation, { min: 1, max: instance?.tokens ?? 100000000000, whole: true }),
        amount: optionalNumberText(validation, { min: 0.01, max: instance?.amount ?? 1000000000 }),
        alerts: z
            .string()
            .transform((typed) =>
                typed
                    .split(/[,;\s]+/)
                    .filter(Boolean)
                    .map(Number),
            )
            .refine((percentages) => alerts.safeParse(percentages).success, t("alertsInvalid")),
        suspend: z.boolean(),
        // Read by `useExchangeRates`
        rates: z.custom<RateRow[]>(),
    });
}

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
    const validation = useTranslations("Validation");
    const format = useFormatter();
    const enteredFrom = ({ limits, currency = "", rates = {} }: BudgetSettings): Entered => ({
        tokens: numberAsTyped(limits.tokens, format),
        amount: numberAsTyped(limits.amount, format),
        alerts: (limits.alerts ?? []).join(", "),
        suspend: limits.suspend ?? false,
        currency,
        rates: rateRows(rates, format),
    });
    const resolver = useMemo(() => zodResolver(budgetForm(instance, t, validation)), [instance, t, validation]);
    const form = useForm<Entered, unknown, z.output<ReturnType<typeof budgetForm>>>({
        resolver,
        defaultValues: enteredFrom(card.values),
        // The rates, between two of its fields, have errors of their own
        shouldFocusError: false,
    });
    const page = usePageForm(
        form,
        { ...card, values: enteredFrom(card.values) },
        { focus: "tokens", fieldOfCode: { AI_COSTS_UNREPORTED: "amount" } },
    );
    const { field: rows } = useController({ control: form.control, name: "rates" });
    const rates = useExchangeRates(rows.value, rows.onChange);

    async function submit({ currency, tokens, amount, alerts, suspend }: z.output<ReturnType<typeof budgetForm>>) {
        const change: BudgetSettings = { limits: { tokens, amount, alerts, suspend } };
        if (!instance) {
            const read = rates.read();
            if (!read.rates) return void read.focusRefused();
            Object.assign(change, { currency, rates: read.rates });
        }
        await page.save(
            (version) => card.onSave(change, version),
            ({ values, version }) => ({ values: enteredFrom(values), version }),
        );
    }
    /** Marks everything that is wrong at once and goes to the first, in the order of the screen */
    function refuse(errors: FieldErrors<Entered>) {
        const read = instance ? undefined : rates.read();
        const wrong = (["tokens", "amount", "alerts"] as const).find((name) => errors[name]);
        if (errors.currency) form.setFocus("currency");
        else if (read && !read.rates) read.focusRefused();
        else if (wrong) form.setFocus(wrong);
    }

    const limit = (key: "tokens" | "amount") => (
        <SettingField
            name={key}
            control={form.control}
            kind={key === "tokens" ? "whole" : "decimal"}
            label={t(key)}
            hint={instance && instance[key] !== null ? t("cap", { value: instance[key] }) : t("noLimit")}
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
                <form method="post" noValidate onSubmit={form.handleSubmit(submit, refuse)} className="space-y-4">
                    {!instance && (
                        <>
                            <SettingField
                                name="currency"
                                control={form.control}
                                kind="code"
                                autoCapitalize="characters"
                                maxLength={3}
                                required
                                label={t("currency")}
                            />
                            <ExchangeRates {...rates.fields} />
                        </>
                    )}
                    <div className="grid items-start gap-3 sm:grid-cols-2">
                        {limit("tokens")}
                        {limit("amount")}
                    </div>
                    <SettingField
                        name="alerts"
                        control={form.control}
                        kind="code"
                        label={t("alerts")}
                        hint={instance?.alerts.length ? t("instanceAlerts", { alerts: instance.alerts.join(", ") }) : t("alertsHint")}
                    />
                    <SettingSwitch name="suspend" control={form.control} label={t("suspend")} />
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
