"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { useListAddress } from "@/components/layout/link-pending";
import { PendingButton } from "@/components/pending-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DELIVERY_STATUSES } from "@/features/notifications/schemas";

/** The Select can't hold an empty value: this one stands for "any". */
const ALL = "all";

type Filters = { from?: string; to?: string; status?: string; ministryId?: string };

const sameFilters = (a: Filters, b: Filters) =>
    a.from === b.from && a.to === b.to && a.status === b.status && a.ministryId === b.ministryId;

/**
 * The Delivery log's filters (period, status, Ministry), kept in the URL. Applied explicitly by the form so typing a
 * date digit by digit never triggers intermediate requests or history entries; stays mounted so focus stays on Apply.
 */
export function DeliveryLogFilters({ ministries, filters }: { ministries: { id: string; name: string }[]; filters: Filters }) {
    const t = useTranslations("DeliveryLog");
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const { reloading, push } = useListAddress();
    const [applied, setApplied] = useState(filters);
    const [draft, setDraft] = useState(filters);

    if (!sameFilters(applied, filters)) {
        setApplied(filters);
        setDraft(filters);
    }

    function submit(event: FormEvent) {
        event.preventDefault();
        const next = new URLSearchParams(searchParams);
        for (const key of ["from", "to", "status", "ministryId"] as const) {
            const value = draft[key];
            if (value && value !== ALL) next.set(key, value);
            else next.delete(key);
        }
        next.delete("page");
        const search = next.toString();
        push(search ? `${pathname}?${search}` : pathname);
    }

    const statuses = {
        [ALL]: t("allStatuses"),
        ...Object.fromEntries(DELIVERY_STATUSES.map((status) => [status, t(`statuses.${status}`)])),
    };
    const ministryItems = { [ALL]: t("allMinistries"), ...Object.fromEntries(ministries.map(({ id, name }) => [id, name])) };
    return (
        <form method="post" role="search" aria-label={t("filters")} onSubmit={submit} className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1.5">
                <Label htmlFor="delivery-log-from">{t("from")}</Label>
                <Input
                    id="delivery-log-from"
                    type="date"
                    className="w-40"
                    value={draft.from ?? ""}
                    onChange={(event) => setDraft({ ...draft, from: event.target.value || undefined })}
                />
            </div>
            <div className="flex flex-col gap-1.5">
                <Label htmlFor="delivery-log-to">{t("to")}</Label>
                <Input
                    id="delivery-log-to"
                    type="date"
                    className="w-40"
                    value={draft.to ?? ""}
                    onChange={(event) => setDraft({ ...draft, to: event.target.value || undefined })}
                />
            </div>
            <div className="flex flex-col gap-1.5">
                <Label htmlFor="delivery-log-status">{t("statusFilter")}</Label>
                <Select
                    items={statuses}
                    value={draft.status ?? ALL}
                    onValueChange={(value) => setDraft({ ...draft, status: value && value !== ALL ? String(value) : undefined })}>
                    <SelectTrigger id="delivery-log-status" className="w-full sm:w-56">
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
            </div>
            <div className="flex flex-col gap-1.5">
                <Label htmlFor="delivery-log-ministry">{t("ministryFilter")}</Label>
                <Select
                    items={ministryItems}
                    value={draft.ministryId ?? ALL}
                    onValueChange={(value) => setDraft({ ...draft, ministryId: value && value !== ALL ? String(value) : undefined })}>
                    <SelectTrigger id="delivery-log-ministry" className="w-full sm:w-56">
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
            <PendingButton type="submit" pending={reloading}>
                {t("apply")}
            </PendingButton>
        </form>
    );
}
