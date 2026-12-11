"use client";

import { ChevronDownIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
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
};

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
            <span id={id} className="text-sm leading-none font-medium">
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
 * with the dates they cover (applied at once), a date range, Ministries and Guests (applied with the button, so typing
 * a date never spends the Reports budget).
 */
export function ReportFilters({ presets, ministries, filters, choices = [] }: ReportFiltersProps) {
    const t = useTranslations("Reports.filters");
    const tReports = useTranslations("Reports");
    const format = useFormatter();
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const id = useId();
    const [draft, setDraft] = useState(filters);

    const dateLabel = (date: string) => format.dateTime(new Date(`${date}T00:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });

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
        router.push(`${pathname}?${next}`, { scroll: false });
    }

    return (
        <div role="search" aria-label={t("period")} className="flex flex-col gap-4 rounded-xl border bg-card p-4">
            <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-sm font-medium">{t("period")}</legend>
                <div className="flex flex-wrap gap-1.5">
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
                <p className="text-xs text-muted-foreground">
                    {t("range", { from: dateLabel(filters.from), to: dateLabel(filters.to) })} · {t("limit")}
                </p>
            </fieldset>
            <div className="flex flex-wrap items-end gap-3">
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`${id}-from`}>{t("from")}</Label>
                    <Input
                        id={`${id}-from`}
                        type="date"
                        className="w-40"
                        value={draft.from}
                        onChange={(event) => setDraft({ ...draft, from: event.target.value })}
                    />
                </div>
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`${id}-to`}>{t("to")}</Label>
                    <Input
                        id={`${id}-to`}
                        type="date"
                        className="w-40"
                        value={draft.to}
                        onChange={(event) => setDraft({ ...draft, to: event.target.value })}
                    />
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
                <div className="flex h-9 items-center gap-2">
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
                <Button type="button" onClick={() => apply(draft)}>
                    {t("apply")}
                </Button>
            </div>
        </div>
    );
}
