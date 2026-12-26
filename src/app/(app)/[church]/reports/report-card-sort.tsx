"use client";

import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { useListAddress } from "@/components/layout/link-pending";
import { useAddressWith } from "@/components/pager";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type SortOption = { value: string; label: string };

/**
 * Sort control for phone cards, changing `?sort=` in the address just as the desktop table headers do. Uses
 * `DropdownMenu` (already loaded by `ReportFilters`) so Reports stay free of `@base-ui/react/select`.
 */
export function ReportCardSort({ sort, options }: { sort: string; options: SortOption[] }) {
    const t = useTranslations("Reports.sort");
    const id = useId();
    const { replace } = useListAddress();
    const hrefWith = useAddressWith();
    const [rawField, rawDirection] = sort.split(":");
    const current = options.find((option) => option.value === rawField) ?? options[0]!;
    const direction: "asc" | "desc" = rawDirection === "desc" ? "desc" : "asc";

    const apply = (nextField: string, nextDirection: "asc" | "desc") =>
        replace(hrefWith({ sort: `${nextField}:${nextDirection}`, page: null }));

    return (
        <div className="flex items-center gap-2 sm:hidden">
            <span id={id} className="sr-only">
                {t("label")}
            </span>
            <DropdownMenu>
                <DropdownMenuTrigger
                    render={
                        <Button type="button" variant="outline" className="flex-1 justify-between" aria-labelledby={`${id} ${id}-value`} />
                    }>
                    <span id={`${id}-value`} className="truncate">
                        {current.label}
                    </span>
                    <ChevronDownIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-60">
                    <DropdownMenuGroup>
                        <DropdownMenuLabel>{t("label")}</DropdownMenuLabel>
                        <DropdownMenuRadioGroup value={current.value} onValueChange={(value) => apply(String(value), direction)}>
                            {options.map((option) => (
                                <DropdownMenuRadioItem key={option.value} value={option.value}>
                                    {option.label}
                                </DropdownMenuRadioItem>
                            ))}
                        </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                </DropdownMenuContent>
            </DropdownMenu>
            <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={direction === "asc" ? t("descending") : t("ascending")}
                onClick={() => apply(current.value, direction === "asc" ? "desc" : "asc")}>
                {direction === "asc" ? <ArrowUpIcon /> : <ArrowDownIcon />}
            </Button>
        </div>
    );
}
