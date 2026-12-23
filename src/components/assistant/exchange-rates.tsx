"use client";
import { XIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { currencyCode, exchangeRate } from "@/features/assistant/schemas";

type Column = "code" | "rate";
type Row = { id: number; code: string; rate: string };
type Refusal = { row: number; column: Column; reason: "rateCodeInvalid" | "rateDuplicate" | "rateInvalid" };

/** A rate as typed, with a decimal comma or point and no thousands separator; undefined when it is anything else. */
const rateOf = (typed: string) => {
    const text = typed.trim();
    return /^\d+([.,]\d+)?$/.test(text) ? exchangeRate.safeParse(Number(text.replace(",", "."))).data : undefined;
};

/** Reads every row, or says which fields can't be understood: nothing typed is ever dropped. */
function readRows(rows: Row[]) {
    const rates: Record<string, number> = {};
    const refusals: Refusal[] = [];
    for (const row of rows) {
        const code = currencyCode.safeParse(row.code.trim().toUpperCase()).data;
        const rate = rateOf(row.rate);
        const repeated = code !== undefined && Object.hasOwn(rates, code);
        if (!code) refusals.push({ row: row.id, column: "code", reason: "rateCodeInvalid" });
        else if (repeated) refusals.push({ row: row.id, column: "code", reason: "rateDuplicate" });
        if (rate === undefined) refusals.push({ row: row.id, column: "rate", reason: "rateInvalid" });
        // A refused rate still claims its code, so a repeated one is found in the same reading
        if (code && !repeated) rates[code] = rate ?? NaN;
    }
    return { rates, refusals };
}

/** The exchange rates being edited, one row per currency. `read` gives them, or null after marking what is refused. */
export function useExchangeRates(saved: Record<string, number>) {
    const format = useFormatter();
    const id = useId();
    const [rows, setRows] = useState<Row[]>(() =>
        Object.entries(saved).map(([code, rate], index) => ({
            id: index,
            code,
            // As the person writes it, whole: neither grouped nor rounded, so saving it back changes nothing
            rate: format.number(rate, { useGrouping: false, maximumFractionDigits: 20 }),
        })),
    );
    const [refusals, setRefusals] = useState<Refusal[]>([]);
    const fieldId = (row: number, column: Column) => `${id}-${column}-${row}`;
    const addId = `${id}-add`;
    const focus = (element: string) => document.getElementById(element)?.focus();

    function read() {
        const result = readRows(rows);
        flushSync(() => setRefusals(result.refusals));
        const first = result.refusals[0];
        if (!first) return result.rates;
        focus(fieldId(first.row, first.column));
        return null;
    }
    function change(row: number, column: Column, value: string) {
        setRows((current) => current.map((item) => (item.id === row ? { ...item, [column]: value } : item)));
        // Correcting either of two equal codes settles both
        setRefusals((current) =>
            current.filter(
                (item) => !(item.row === row && item.column === column) && !(column === "code" && item.reason === "rateDuplicate"),
            ),
        );
    }
    function add() {
        const row = Math.max(-1, ...rows.map((item) => item.id)) + 1;
        flushSync(() => setRows([...rows, { id: row, code: "", rate: "" }]));
        focus(fieldId(row, "code"));
    }
    function remove(row: number) {
        setRows((current) => current.filter((item) => item.id !== row));
        setRefusals((current) => current.filter((item) => item.row !== row && item.reason !== "rateDuplicate"));
        focus(addId);
    }
    return { read, fields: { rows, refusals, fieldId, addId, change, add, remove } };
}

export function ExchangeRates({ rows, refusals, fieldId, addId, change, add, remove }: ReturnType<typeof useExchangeRates>["fields"]) {
    const t = useTranslations("AssistantBudget");
    const hintId = `${addId}-hint`;
    function entry(row: Row, column: Column) {
        const id = fieldId(row.id, column);
        const refusal = refusals.find((item) => item.row === row.id && item.column === column);
        return (
            <Field data-invalid={!!refusal}>
                <FieldLabel htmlFor={id}>{t(column === "code" ? "rateCode" : "rate")}</FieldLabel>
                <Input
                    id={id}
                    name={id}
                    value={row[column]}
                    onChange={(event) => change(row.id, column, event.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    {...(column === "code" ? { autoCapitalize: "characters" } : { inputMode: "decimal" })}
                    aria-invalid={!!refusal}
                    aria-describedby={refusal ? `${id}-error` : undefined}
                />
                {refusal && <FieldError id={`${id}-error`}>{t(refusal.reason)}</FieldError>}
            </Field>
        );
    }
    return (
        <FieldSet aria-describedby={hintId}>
            <FieldLegend variant="label">{t("rates")}</FieldLegend>
            <FieldDescription id={hintId}>{t("ratesHint")}</FieldDescription>
            {rows.length > 0 && (
                <ul className="space-y-3">
                    {rows.map((row, index) => (
                        <li key={row.id} className="grid grid-cols-[1fr_1fr_auto] items-start gap-3">
                            {entry(row, "code")}
                            {entry(row, "rate")}
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="mt-7"
                                aria-label={t("rateRemove", { code: row.code.trim().toUpperCase() || index + 1 })}
                                onClick={() => remove(row.id)}>
                                <XIcon />
                            </Button>
                        </li>
                    ))}
                </ul>
            )}
            <Button id={addId} type="button" variant="outline" className="self-start" onClick={add}>
                {t("rateAdd")}
            </Button>
        </FieldSet>
    );
}
