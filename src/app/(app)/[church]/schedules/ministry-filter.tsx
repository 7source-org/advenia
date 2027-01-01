"use client";

import Form from "next/form";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useRef } from "react";
import { useListAddress } from "@/components/layout/link-pending";
import { useAddressWith } from "@/components/pager";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { pendingMonth } from "../month-navigation";

type MinistryFilterProps = {
    month: string;
    /** The Ministry the page shows; none is all of them */
    selected: string | undefined;
    ministries: { ministryId: string; name: string }[];
};

/**
 * The Ministry whose Schedules the month shows. It changes the address inside the application, back to the first page. Before
 * the page is interactive the browser submits it by itself, as a GET: that is why it is a native `<select>`.
 */
export function MinistryFilter({ month, selected = "", ministries }: MinistryFilterProps) {
    const t = useTranslations("Schedules");
    const addressWith = useAddressWith();
    const { replace } = useListAddress();
    const select = useRef<HTMLSelectElement>(null);

    /** The month and Ministry this field shows or has just asked for */
    const shown = useRef(`${month} ${selected}`);

    // The page changed elsewhere (the menu, another month, Back): the field follows. A choice made after one's own filter stays
    useEffect(() => {
        const address = `${month} ${selected}`;
        if (shown.current === address) return;
        shown.current = address;
        if (select.current) select.current.value = selected;
    }, [month, selected]);

    function submit(event: FormEvent) {
        event.preventDefault();
        const targetMonth = pendingMonth() ?? month;
        const ministryId = select.current?.value ?? "";
        shown.current = `${targetMonth} ${ministryId}`;
        replace(addressWith({ month: targetMonth, ministryId: ministryId || null, page: null }));
    }

    return (
        <Form action="" prefetch={false} onSubmit={submit} className="flex items-end gap-2">
            <input type="hidden" name="month" value={month} />
            <Field>
                <FieldLabel htmlFor="schedule-ministry">{t("ministry")}</FieldLabel>
                {/* eslint-disable-next-line advenia/no-native-select -- E2: the filter form submits as a native GET before the page is interactive */}
                <select
                    ref={select}
                    id="schedule-ministry"
                    name="ministryId"
                    defaultValue={selected}
                    className="h-12 rounded-lg border border-input bg-card px-3.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50">
                    <option value="">{t("allMinistries")}</option>
                    {ministries.map(({ ministryId, name }) => (
                        <option key={ministryId} value={ministryId}>
                            {name}
                        </option>
                    ))}
                </select>
            </Field>
            <Button type="submit" variant="outline">
                {t("filter")}
            </Button>
        </Form>
    );
}
