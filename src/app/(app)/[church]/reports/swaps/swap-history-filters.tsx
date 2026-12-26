"use client";

import { useTranslations } from "next-intl";
import type { ReportPreset } from "@/features/reports/periods";
import { type ReportMinistry, SWAP_KINDS, SWAP_OUTCOMES } from "@/features/reports/schemas";
import { type ReportFilterValues, ReportFilters } from "../report-filters";

type SwapHistoryFiltersProps = {
    presets: { key: ReportPreset; from: string; to: string }[];
    ministries: ReportMinistry[];
    filters: ReportFilterValues;
    invalidAddress?: boolean;
};

/** The Report filters, plus the Swap history's outcome and kind. */
export function SwapHistoryFilters(props: SwapHistoryFiltersProps) {
    const t = useTranslations("Reports.filters");
    const tSwaps = useTranslations("Swaps");
    return (
        <ReportFilters
            {...props}
            choices={[
                {
                    param: "outcome",
                    label: t("outcomes"),
                    allLabel: t("allOutcomes"),
                    someLabel: (count) => t("someOutcomes", { count }),
                    options: SWAP_OUTCOMES.map((value) => ({ value, label: tSwaps(`status.${value}`) })),
                },
                {
                    param: "kind",
                    label: t("kinds"),
                    allLabel: t("allKinds"),
                    // Two kinds: both chosen reads as all
                    someLabel: () => t("allKinds"),
                    options: SWAP_KINDS.map((value) => ({ value, label: tSwaps(`kind.${value}`) })),
                },
            ]}
        />
    );
}
