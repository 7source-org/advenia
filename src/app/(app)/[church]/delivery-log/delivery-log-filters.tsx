"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DELIVERY_STATUSES } from "@/features/notifications/schemas";

/** The Select can't hold an empty value: this one stands for "any". */
const ALL = "all";

type Filters = { from?: string; to?: string; status?: string; ministryId?: string };

/** The Delivery log's filters (period, status, Ministry), kept in the URL; changing one goes back to the first page. */
export function DeliveryLogFilters({ ministries, filters }: { ministries: { id: string; name: string }[]; filters: Filters }) {
    const t = useTranslations("DeliveryLog");
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();

    function apply(name: keyof Filters, value: string | null) {
        const next = new URLSearchParams(searchParams);
        if (value && value !== ALL) next.set(name, value);
        else next.delete(name);
        next.delete("page");
        const search = next.toString();
        router.push(search ? `${pathname}?${search}` : pathname, { scroll: false });
    }

    const statuses = {
        [ALL]: t("allStatuses"),
        ...Object.fromEntries(DELIVERY_STATUSES.map((status) => [status, t(`statuses.${status}`)])),
    };
    const ministryItems = { [ALL]: t("allMinistries"), ...Object.fromEntries(ministries.map(({ id, name }) => [id, name])) };
    return (
        <div role="search" aria-label={t("filters")} className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1.5">
                <Label htmlFor="delivery-log-from">{t("from")}</Label>
                <Input
                    id="delivery-log-from"
                    type="date"
                    className="w-40"
                    defaultValue={filters.from}
                    onChange={(event) => apply("from", event.target.value || null)}
                />
            </div>
            <div className="flex flex-col gap-1.5">
                <Label htmlFor="delivery-log-to">{t("to")}</Label>
                <Input
                    id="delivery-log-to"
                    type="date"
                    className="w-40"
                    defaultValue={filters.to}
                    onChange={(event) => apply("to", event.target.value || null)}
                />
            </div>
            <Select items={statuses} value={filters.status ?? ALL} onValueChange={(value) => apply("status", value ? String(value) : null)}>
                <SelectTrigger aria-label={t("statusFilter")} className="w-full sm:w-44">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {Object.entries(statuses).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                            {label}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            <Select
                items={ministryItems}
                value={filters.ministryId ?? ALL}
                onValueChange={(value) => apply("ministryId", value ? String(value) : null)}>
                <SelectTrigger aria-label={t("ministryFilter")} className="w-full sm:w-56">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {Object.entries(ministryItems).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                            {label}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    );
}
