"use client";

import { useTranslations } from "next-intl";
import { useListAddress } from "@/components/layout/link-pending";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ALL_MINISTRIES = "__all__";

/** Narrows the queue to one Ministry: each choice is an address. */
export function MinistryFilter({
    selected,
    allHref,
    ministries,
}: {
    selected: string | null;
    allHref: string;
    ministries: readonly { ministryId: string; name: string; href: string }[];
}) {
    const t = useTranslations("Swaps");
    const { replace } = useListAddress();
    return (
        <Select
            items={Object.fromEntries([
                [ALL_MINISTRIES, t("allMinistries")],
                ...ministries.map(({ ministryId, name }) => [ministryId, name]),
            ])}
            value={selected ?? ALL_MINISTRIES}
            onValueChange={(value) => replace(ministries.find(({ ministryId }) => ministryId === value)?.href ?? allHref)}>
            <SelectTrigger size="sm" className="w-full text-sm" aria-label={t("ministryFilterLabel")}>
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value={ALL_MINISTRIES}>{t("allMinistries")}</SelectItem>
                {ministries.map(({ ministryId, name }) => (
                    <SelectItem key={ministryId} value={ministryId}>
                        {name}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}
