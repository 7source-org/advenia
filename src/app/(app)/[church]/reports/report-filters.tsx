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

export type ReportFilterValues = { from: string; to: string; ministryId: string[]; includeGuests: boolean };

type ReportFiltersProps = {
    presets: { key: ReportPreset; from: string; to: string }[];
    ministries: ReportMinistry[];
    filters: ReportFilterValues;
};

/**
 * A Report's filters, kept in the page address so a reload or a shared link shows the same Report: period presets
 * with the dates they cover (applied at once), a date range, Ministries and Guests (applied with the button, so typing
 * a date never spends the Reports budget).
 */
export function ReportFilters({ presets, ministries, filters }: ReportFiltersProps) {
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
        setDraft(values);
        router.push(`${pathname}?${next}`, { scroll: false });
    }

    const selected = ministries.filter(({ id: ministryId }) => draft.ministryId.includes(ministryId));
    const ministriesLabel =
        selected.length === 0
            ? t("allMinistries")
            : selected.length === 1
              ? selected[0]!.name
              : t("someMinistries", { count: selected.length });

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
                <div className="flex flex-col gap-1.5">
                    <span id={`${id}-ministries`} className="text-sm leading-none font-medium">
                        {t("ministries")}
                    </span>
                    <DropdownMenu>
                        <DropdownMenuTrigger
                            render={
                                <Button
                                    variant="outline"
                                    className="w-full justify-between sm:w-56"
                                    aria-labelledby={`${id}-ministries ${id}-ministries-value`}
                                />
                            }>
                            <span id={`${id}-ministries-value`} className="truncate">
                                {ministriesLabel}
                            </span>
                            <ChevronDownIcon />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent className="w-64">
                            <DropdownMenuGroup>
                                <DropdownMenuLabel>{t("ministries")}</DropdownMenuLabel>
                                {ministries.map((ministry) => (
                                    <DropdownMenuCheckboxItem
                                        key={ministry.id}
                                        closeOnClick={false}
                                        checked={draft.ministryId.includes(ministry.id)}
                                        onCheckedChange={(checked) =>
                                            setDraft({
                                                ...draft,
                                                ministryId: checked
                                                    ? [...draft.ministryId, ministry.id]
                                                    : draft.ministryId.filter((other) => other !== ministry.id),
                                            })
                                        }>
                                        {ministry.deleted ? tReports("deletedMinistry", { name: ministry.name }) : ministry.name}
                                    </DropdownMenuCheckboxItem>
                                ))}
                            </DropdownMenuGroup>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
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
