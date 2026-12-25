"use client";
import { XIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { currencyCode, exchangeRate } from "@/features/assistant/schemas";
import { numberAsTyped, parseNumber } from "@/lib/number-text";

type Column = "code" | "rate";
export type RateRow = { id: number; code: string; rate: string };
type Refusal = { row: number; column: Column; reason: "rateCodeInvalid" | "rateDuplicate" | "rateInvalid" };

const rateOf = (typed: string) => exchangeRate.safeParse(parseNumber(typed)).data;

/** Reads every row, or says which fields can't be understood: nothing typed is ever dropped. */
function readRows(rows: RateRow[]) {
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

/** The rows of the rates kept, in their order. */
export const rateRows = (kept: Record<string, number>, format: ReturnType<typeof useFormatter>): RateRow[] =>
    Object.entries(kept).map(([code, rate], index) => ({
        id: index,
        code,
        rate: numberAsTyped(rate, format),
    }));

/**
 * Edits the exchange rates, one row per currency, which its form holds. `read` gives them, or null after marking what
 * is refused; `focusRefused` then goes to the first of those fields.
 */
export function useExchangeRates(rows: RateRow[], setRows: (rows: RateRow[]) => void) {
    const id = useId();
    const [refusals, setRefusals] = useState<Refusal[]>([]);
    const fieldId = (row: number, column: Column) => `${id}-${column}-${row}`;
    const addId = `${id}-add`;
    const focus = (element: string) => document.getElementById(element)?.focus();

    function read() {
        const result = readRows(rows);
        flushSync(() => setRefusals(result.refusals));
        const [first] = result.refusals;
        return { rates: first ? null : result.rates, focusRefused: () => first && focus(fieldId(first.row, first.column)) };
    }
    function change(row: number, column: Column, value: string) {
        setRows(rows.map((item) => (item.id === row ? { ...item, [column]: value } : item)));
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
        setRows(rows.filter((item) => item.id !== row));
        setRefusals((current) => current.filter((item) => item.row !== row && item.reason !== "rateDuplicate"));
        focus(addId);
    }
    return { read, fields: { rows, refusals, fieldId, addId, change, add, remove } };
}

export function ExchangeRates({ rows, refusals, fieldId, addId, change, add, remove }: ReturnType<typeof useExchangeRates>["fields"]) {
    const t = useTranslations("AssistantBudget");
    const hintId = `${addId}-hint`;
    function entry(row: RateRow, column: Column) {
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
                />
                {refusal && <FieldError>{t(refusal.reason)}</FieldError>}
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
