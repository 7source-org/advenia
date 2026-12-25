"use client";

import { useTranslations } from "next-intl";
import type { ComponentProps } from "react";
import { RetryInList, useRetryInList } from "@/components/retry-in-list";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox";

type CountryListComboboxProps = Pick<ComponentProps<typeof ComboboxInput>, "id" | "placeholder" | "disabled" | "aria-invalid"> & {
    /** What the list offers; none until it was read */
    items: string[] | undefined;
    /** Why it could not be read */
    error: string | undefined;
    /** Reads the list, unless it is here or on its way: asked as the person comes to the field */
    load: () => void;
    value: string;
    onChoose: (value: string) => void;
    labelOf: (value: string) => string;
    emptyMessage: string;
    ref?: (field: HTMLInputElement | null) => void;
};

/** A choice among the countries, or the time zones of one, whose list arrives when the field is reached. */
export function CountryListCombobox({
    items,
    error,
    load,
    value,
    onChoose,
    labelOf,
    emptyMessage,
    ref,
    disabled,
    ...input
}: CountryListComboboxProps) {
    const t = useTranslations("Common");
    const { fieldProps, buttonProps } = useRetryInList(ref);
    return (
        <Combobox
            items={items ?? []}
            value={value || null}
            onValueChange={(chosen) => onChoose(chosen ?? "")}
            onOpenChange={(open) => open && load()}
            itemToStringLabel={labelOf}
            disabled={disabled}>
            <ComboboxInput {...input} {...fieldProps} onFocus={load} className="w-full" />
            <ComboboxContent aria-busy={!items && !error}>
                <ComboboxEmpty className="px-3">{items ? emptyMessage : (error ?? t("loading"))}</ComboboxEmpty>
                {error && <RetryInList {...buttonProps(load)} />}
                <ComboboxList>
                    {(item: string) => (
                        <ComboboxItem key={item} value={item}>
                            {labelOf(item)}
                        </ComboboxItem>
                    )}
                </ComboboxList>
            </ComboboxContent>
        </Combobox>
    );
}
