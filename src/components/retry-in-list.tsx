"use client";

import { useTranslations } from "next-intl";
import { type ComponentProps, type Ref, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { ComboboxInput } from "@/components/ui/combobox";

type FieldProps = Required<Pick<ComponentProps<typeof ComboboxInput>, "onKeyDown">> & { ref: (field: HTMLInputElement | null) => void };

/**
 * "Try again" inside the list of a combobox that could not be read, within reach of the keyboard. `fieldProps` go to the
 * `ComboboxInput`, whose form's ref is `ref`; `buttonProps(retry)` to the `RetryInList`.
 */
export function useRetryInList(ref?: (field: HTMLInputElement | null) => void) {
    const field = useRef<HTMLInputElement>(null);
    const button = useRef<HTMLButtonElement>(null);
    const fieldProps: FieldProps = {
        ref: (element) => {
            field.current = element;
            ref?.(element);
        },
        onKeyDown: (event) => {
            if (event.key !== "Tab" || event.shiftKey || !button.current) return;
            // Tab closes the list and moves on; while the list failed, it goes to the button in it instead
            event.preventDefault();
            event.preventBaseUIHandler();
            button.current.focus();
        },
    };
    return {
        fieldProps,
        buttonProps: (retry: () => void) => ({
            ref: button,
            onClick: () => {
                // The button goes away with the error: the focus returns to the field, where typing goes on
                field.current?.focus();
                retry();
            },
        }),
    };
}

export function RetryInList(props: { ref: Ref<HTMLButtonElement>; onClick: () => void }) {
    const t = useTranslations("Common");
    return (
        <div className="flex justify-center pb-2">
            <Button type="button" variant="outline" size="sm" {...props}>
                {t("tryAgain")}
            </Button>
        </div>
    );
}
