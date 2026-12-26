"use client";

import Form from "next/form";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useRef } from "react";
import { NavigationLink, useListAddress } from "@/components/layout/link-pending";
import { useAddressWith } from "@/components/pager";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type AddressSearchProps = {
    label: string;
    placeholder: string;
    submitLabel: string;
    /** Query parameter name (defaults to `search`) */
    param?: string;
    maxLength?: number;
};

/**
 * The search of a list whose text may live in the address (`?search=` or another parameter): never one for people. It changes
 * the address inside the application, back to the first page, with the other filters, order and page size kept. Before the page
 * is interactive the browser submits it by itself, as a GET.
 */
export function AddressSearch({ label, placeholder, submitLabel, param = "search", maxLength = 100 }: AddressSearchProps) {
    const t = useTranslations("Common");
    const searchParams = useSearchParams();
    const search = searchParams.get(param) ?? "";
    const addressWith = useAddressWith();
    const { replace } = useListAddress();
    const input = useRef<HTMLInputElement>(null);
    /** The search this field shows or has just asked for */
    const shown = useRef(search);

    // Keep sort, pageSize and other filters on a non-JS GET submission too
    const preserved = [...searchParams.entries()].filter(([key]) => key !== param && key !== "page");

    // The address changed elsewhere (the menu, Back, Clear): the field follows. What is typed after one's own search stays
    useEffect(() => {
        if (shown.current === search) return;
        shown.current = search;
        if (input.current) input.current.value = search;
    }, [search]);

    function submit(event: FormEvent) {
        event.preventDefault();
        const text = input.current?.value.trim() ?? "";
        shown.current = text;
        replace(addressWith({ [param]: text || null, page: null }));
    }

    return (
        <Form action="" role="search" prefetch={false} onSubmit={submit} className="flex max-w-md gap-2">
            {preserved.map(([key, value], index) => (
                <input key={`${key}-${index}`} type="hidden" name={key} value={value} />
            ))}
            <Input
                ref={input}
                name={param}
                type="search"
                defaultValue={search}
                maxLength={maxLength}
                autoComplete="off"
                placeholder={placeholder}
                aria-label={label}
            />
            <Button type="submit" variant="outline">
                {submitLabel}
            </Button>
            {search && (
                <NavigationLink
                    href={addressWith({ [param]: null, page: null })}
                    replace
                    scroll={false}
                    prefetch={false}
                    className={buttonVariants({ variant: "ghost" })}>
                    {t("clear")}
                </NavigationLink>
            )}
        </Form>
    );
}
