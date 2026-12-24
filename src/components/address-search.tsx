"use client";

import { useSearchParams } from "next/navigation";
import Form from "next/form";
import { type FormEvent, useEffect, useRef } from "react";
import { useListAddress } from "@/components/layout/link-pending";
import { useAddressWith } from "@/components/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type AddressSearchProps = { label: string; placeholder: string; submitLabel: string; maxLength?: number };

/**
 * The search of a list whose text may live in the address (`?search=`): never one for people. It changes the address inside
 * the application, back to the first page, with the other filters and the order kept. Before the page is interactive the
 * browser submits it by itself, as a GET.
 */
export function AddressSearch({ label, placeholder, submitLabel, maxLength = 100 }: AddressSearchProps) {
    const search = useSearchParams().get("search") ?? "";
    const addressWith = useAddressWith();
    const { replace } = useListAddress();
    const input = useRef<HTMLInputElement>(null);
    /** The search this field shows or has just asked for */
    const shown = useRef(search);

    // The address changed elsewhere (the menu, Back): the field follows. What is typed after one's own search stays
    useEffect(() => {
        if (shown.current === search) return;
        shown.current = search;
        if (input.current) input.current.value = search;
    }, [search]);

    function submit(event: FormEvent) {
        event.preventDefault();
        const text = input.current?.value.trim() ?? "";
        shown.current = text;
        replace(addressWith({ search: text || null, page: null }));
    }

    return (
        <Form action="" role="search" prefetch={false} onSubmit={submit} className="flex max-w-md gap-2">
            <Input
                ref={input}
                name="search"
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
        </Form>
    );
}
