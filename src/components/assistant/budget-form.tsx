"use client";
import { useId } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { budget as budgetSchema, type Budget, type UsageSettings } from "@/features/assistant/schemas";

/** Rates as typed: `USD=5.1, EUR=5.9`. */
const ratesOf = (text: string) =>
    Object.fromEntries(
        text
            .split(/[,;\n]/)
            .map((entry) => entry.split("=").map((part) => part.trim()))
            .filter(([code, rate]) => code && rate)
            .map(([code, rate]) => [code!.toUpperCase(), Number(rate)]),
    );

/**
 * Monthly assistant limits: the Instance's (with its reporting currency and exchange rates), the caps of every Church,
 * or a Church's own, never above them (an empty field follows the Instance).
 */
export function BudgetForm({
    values,
    instance,
    usage,
    busy,
    onSave,
}: {
    values: Partial<Budget>;
    /** The Instance's limits, when a Church sets its own */
    instance?: Budget;
    /** The Instance's reporting currency and rates, when the Instance sets its limits */
    usage?: Pick<UsageSettings, "currency" | "rates">;
    busy: boolean;
    onSave: (change: { limits: Partial<Budget>; currency?: string; rates?: Record<string, number> }) => void;
}) {
    const t = useTranslations("AssistantBudget");
    const errors = useTranslations("Errors");
    const id = useId();
    const limit = (key: "tokens" | "amount") => (
        <Field>
            <FieldLabel htmlFor={id + key}>{t(key)}</FieldLabel>
            <Input
                id={id + key}
                name={key}
                type="number"
                inputMode="decimal"
                min={key === "tokens" ? 1 : 0.01}
                step={key === "tokens" ? 1 : 0.01}
                max={instance?.[key] ?? undefined}
                defaultValue={values[key] ?? ""}
                aria-describedby={id + key + "-hint"}
            />
            <FieldDescription id={id + key + "-hint"}>
                {instance && instance[key] !== null ? t("cap", { value: instance[key] }) : t("noLimit")}
            </FieldDescription>
        </Field>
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
                <form
                    method="post"
                    onSubmit={(event) => {
                        event.preventDefault();
                        const data = new FormData(event.currentTarget);
                        const number = (key: string) => {
                            const value = String(data.get(key) ?? "").trim();
                            return value ? Number(value) : null;
                        };
                        const alerts = String(data.get("alerts") ?? "")
                            .split(/[,;\s]+/)
                            .filter(Boolean)
                            .map(Number);
                        const parsed = budgetSchema.safeParse({
                            tokens: number("tokens"),
                            amount: number("amount"),
                            alerts,
                            suspend: data.has("suspend"),
                        });
                        if (!parsed.success) return void toast.error(errors("invalidData"));
                        if (!usage) return onSave({ limits: parsed.data });
                        onSave({
                            limits: parsed.data,
                            currency: String(data.get("currency") ?? "")
                                .trim()
                                .toUpperCase(),
                            rates: ratesOf(String(data.get("rates") ?? "")),
                        });
                    }}>
                    <fieldset disabled={busy} className="space-y-4">
                        {usage && (
                            <div className="grid gap-3 sm:grid-cols-2">
                                <Field>
                                    <FieldLabel htmlFor={id + "currency"}>{t("currency")}</FieldLabel>
                                    <Input
                                        id={id + "currency"}
                                        name="currency"
                                        required
                                        pattern="[A-Za-z]{3}"
                                        maxLength={3}
                                        defaultValue={usage.currency}
                                    />
                                </Field>
                                <Field>
                                    <FieldLabel htmlFor={id + "rates"}>{t("rates")}</FieldLabel>
                                    <Input
                                        id={id + "rates"}
                                        name="rates"
                                        defaultValue={Object.entries(usage.rates)
                                            .map(([code, rate]) => `${code}=${rate}`)
                                            .join(", ")}
                                        aria-describedby={id + "rates-hint"}
                                    />
                                    <FieldDescription id={id + "rates-hint"}>{t("ratesHint")}</FieldDescription>
                                </Field>
                            </div>
                        )}
                        <div className="grid gap-3 sm:grid-cols-2">
                            {limit("tokens")}
                            {limit("amount")}
                        </div>
                        <Field>
                            <FieldLabel htmlFor={id + "alerts"}>{t("alerts")}</FieldLabel>
                            <Input
                                id={id + "alerts"}
                                name="alerts"
                                defaultValue={(values.alerts ?? []).join(", ")}
                                aria-describedby={id + "alerts-hint"}
                            />
                            <FieldDescription id={id + "alerts-hint"}>
                                {instance?.alerts.length ? t("instanceAlerts", { alerts: instance.alerts.join(", ") }) : t("alertsHint")}
                            </FieldDescription>
                        </Field>
                        <div className="flex items-center gap-2">
                            <Checkbox
                                id={id + "suspend"}
                                name="suspend"
                                defaultChecked={values.suspend ?? false}
                                aria-labelledby={id + "suspend-label"}
                            />
                            <label id={id + "suspend-label"} htmlFor={id + "suspend"}>
                                {t("suspend")}
                            </label>
                        </div>
                        {instance?.suspend && <p className="text-sm text-muted-foreground">{t("instanceSuspends")}</p>}
                        <Button type="submit" className="hover:bg-primary hover:underline">
                            {t("save")}
                        </Button>
                    </fieldset>
                </form>
            </CardContent>
        </Card>
    );
}
