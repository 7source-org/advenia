"use client";

import { ChevronDownIcon } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { type FormEvent, useId, useRef, useState } from "react";
import { useListAddress } from "@/components/layout/link-pending";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuLabel,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ReportPreset } from "@/features/reports/periods";
import type { ReportMinistry } from "@/features/reports/schemas";

/** A Report's own repeatable filter beyond the common ones (the Swap history's outcome and kind). */
export type ReportChoice = {
    /** Its query parameter */
    param: string;
    label: string;
    /** What the button says when nothing is chosen (every option) */
    allLabel: string;
    /** What it says when several are chosen */
    someLabel: (count: number) => string;
    options: { value: string; label: string }[];
};

export type ReportFilterValues = {
    from: string;
    to: string;
    ministryId: string[];
    includeGuests: boolean;
    /** The chosen values of each of the Report's own filters, by query parameter */
    choices?: Record<string, string[]>;
};

type ReportFiltersProps = {
    presets: { key: ReportPreset; from: string; to: string }[];
    ministries: ReportMinistry[];
    filters: ReportFilterValues;
    choices?: ReportChoice[];
    /** True when the address carried an invalid filter and the page fell back to the default filters */
    invalidAddress?: boolean;
};

const filterSignature = (values: ReportFilterValues) => JSON.stringify(values);

/** A filter of several values, none meaning all: a dropdown of checkboxes. */
function ChoiceMenu({
    id,
    choice,
    selected,
    onChange,
}: {
    id: string;
    choice: ReportChoice;
    selected: string[];
    onChange: (selected: string[]) => void;
}) {
    const chosen = choice.options.filter(({ value }) => selected.includes(value));
    const summary = chosen.length === 0 ? choice.allLabel : chosen.length === 1 ? chosen[0]!.label : choice.someLabel(chosen.length);
    return (
        <div className="flex flex-col gap-1.5">
            <span id={id} className="type-label">
                {choice.label}
            </span>
            <DropdownMenu>
                <DropdownMenuTrigger
                    render={<Button variant="outline" className="w-full justify-between sm:w-56" aria-labelledby={`${id} ${id}-value`} />}>
                    <span id={`${id}-value`} className="truncate">
                        {summary}
                    </span>
                    <ChevronDownIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-64">
                    <DropdownMenuGroup>
                        <DropdownMenuLabel>{choice.label}</DropdownMenuLabel>
                        {choice.options.map((option) => (
                            <DropdownMenuCheckboxItem
                                key={option.value}
                                closeOnClick={false}
                                checked={selected.includes(option.value)}
                                onCheckedChange={(checked) =>
                                    onChange(checked ? [...selected, option.value] : selected.filter((other) => other !== option.value))
                                }>
                                {option.label}
                            </DropdownMenuCheckboxItem>
                        ))}
                    </DropdownMenuGroup>
                </DropdownMenuContent>
            </DropdownMenu>
        </div>
    );
}

/**
 * A Report's filters, kept in the page address so a reload or a shared link shows the same Report: period presets
 * with the dates they cover (applied at once), a date range, Ministries and Guests (applied with the button or Enter,
 * so typing a date never spends the Reports budget). Stays mounted across filter changes so focus stays on the button.
 */
export function ReportFilters({ presets, ministries, filters, choices = [], invalidAddress = false }: ReportFiltersProps) {
    const t = useTranslations("Reports.filters");
    const tReports = useTranslations("Reports");
    const format = useFormatter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const { reloading, replace } = useListAddress();
    const id = useId();
    const fromRef = useRef<HTMLInputElement>(null);
    const toRef = useRef<HTMLInputElement>(null);

    const signature = filterSignature(filters);
    const [appliedSignature, setAppliedSignature] = useState(signature);
    const [draft, setDraft] = useState(filters);
    const [dateErrors, setDateErrors] = useState<{ from?: string; to?: string }>({});

    if (appliedSignature !== signature) {
        setAppliedSignature(signature);
        setDraft(filters);
        setDateErrors({});
    }

    const dateLabel = (date: string) => format.dateTime(new Date(`${date}T00:00:00Z`), "table", { timeZone: "UTC" });

    function apply(values: ReportFilterValues) {
        const next = new URLSearchParams(searchParams);
        next.set("from", values.from);
        next.set("to", values.to);
        next.delete("ministryId");
        for (const ministryId of values.ministryId) next.append("ministryId", ministryId);
        if (values.includeGuests) next.delete("includeGuests");
        else next.set("includeGuests", "false");
        for (const { param } of choices) {
            next.delete(param);
            for (const value of values.choices?.[param] ?? []) next.append(param, value);
        }
        setDraft(values);
        setDateErrors({});
        replace(`${pathname}?${next}`);
    }

    function submit(event: FormEvent) {
        event.preventDefault();
        const errors: { from?: string; to?: string } = {};
        if (!draft.from) errors.from = t("dateRequired");
        if (!draft.to) errors.to = t("dateRequired");
        if (errors.from || errors.to) {
            setDateErrors(errors);
            if (errors.from) fromRef.current?.focus();
            else toRef.current?.focus();
            return;
        }
        apply(draft);
    }

    return (
        <form
            method="post"
            role="search"
            aria-label={t("label")}
            noValidate
            onSubmit={submit}
            className="flex flex-col gap-4 rounded-xl bg-card shadow-card dark:ring-1 dark:ring-border p-6">
            {invalidAddress && (
                <p role="status" className="rounded-lg border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
                    {t("invalidAddress")}
                </p>
            )}
            <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 type-label">{t("period")}</legend>
                <div className="flex flex-wrap gap-2">
                    {presets.map((preset) => {
                        const active = preset.from === filters.from && preset.to === filters.to;
                        return (
                            <Button
                                key={preset.key}
                                type="button"
                                size="sm"
                                variant={active ? "default" : "outline"}
                                aria-pressed={active}
                                onClick={() => apply({ ...draft, from: preset.from, to: preset.to })}>
                                {t(`presets.${preset.key}`)}
                            </Button>
                        );
                    })}
                </div>
                <p className="text-sm text-muted-foreground">
                    {t("range", { from: dateLabel(filters.from), to: dateLabel(filters.to) })} · {t("limit")}
                </p>
            </fieldset>
            <div className="flex flex-wrap items-end gap-3">
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`${id}-from`}>{t("from")}</Label>
                    <Input
                        ref={fromRef}
                        id={`${id}-from`}
                        type="date"
                        className="w-44"
                        value={draft.from}
                        aria-invalid={Boolean(dateErrors.from) || undefined}
                        aria-describedby={dateErrors.from ? `${id}-from-error` : undefined}
                        onChange={(event) => {
                            const value = event.target.value;
                            setDraft({ ...draft, from: value });
                            if (value && dateErrors.from) setDateErrors((current) => ({ ...current, from: undefined }));
                        }}
                    />
                    {dateErrors.from && (
                        <p id={`${id}-from-error`} role="alert" className="text-sm text-destructive">
                            {dateErrors.from}
                        </p>
                    )}
                </div>
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`${id}-to`}>{t("to")}</Label>
                    <Input
                        ref={toRef}
                        id={`${id}-to`}
                        type="date"
                        className="w-44"
                        value={draft.to}
                        aria-invalid={Boolean(dateErrors.to) || undefined}
                        aria-describedby={dateErrors.to ? `${id}-to-error` : undefined}
                        onChange={(event) => {
                            const value = event.target.value;
                            setDraft({ ...draft, to: value });
                            if (value && dateErrors.to) setDateErrors((current) => ({ ...current, to: undefined }));
                        }}
                    />
                    {dateErrors.to && (
                        <p id={`${id}-to-error`} role="alert" className="text-sm text-destructive">
                            {dateErrors.to}
                        </p>
                    )}
                </div>
                <ChoiceMenu
                    id={`${id}-ministries`}
                    choice={{
                        param: "ministryId",
                        label: t("ministries"),
                        allLabel: t("allMinistries"),
                        someLabel: (count) => t("someMinistries", { count }),
                        options: ministries.map((ministry) => ({
                            value: ministry.id,
                            label: ministry.deleted ? tReports("deletedMinistry", { name: ministry.name }) : ministry.name,
                        })),
                    }}
                    selected={draft.ministryId}
                    onChange={(ministryId) => setDraft({ ...draft, ministryId })}
                />
                {choices.map((choice) => (
                    <ChoiceMenu
                        key={choice.param}
                        id={`${id}-${choice.param}`}
                        choice={choice}
                        selected={draft.choices?.[choice.param] ?? []}
                        onChange={(selected) => setDraft({ ...draft, choices: { ...draft.choices, [choice.param]: selected } })}
                    />
                ))}
                <div className="flex h-12 items-center gap-2">
                    <Checkbox
                        id={`${id}-guests`}
                        aria-labelledby={`${id}-guests-label`}
                        checked={draft.includeGuests}
                        onCheckedChange={(checked) => setDraft({ ...draft, includeGuests: checked })}
                    />
                    <Label id={`${id}-guests-label`} htmlFor={`${id}-guests`} className="font-normal">
                        {t("includeGuests")}
                    </Label>
                </div>
                <PendingButton type="submit" pending={reloading}>
                    {t("apply")}
                </PendingButton>
            </div>
        </form>
    );
}
