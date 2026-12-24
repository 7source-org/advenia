"use client";

import { useTranslations } from "next-intl";
import { type ComponentProps, type ReactNode, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox";
import { usePersonSearch } from "@/hooks/use-person-search";
import type { ActionResult } from "@/lib/action";

type Named = { id: string; name: string };

type PersonComboboxProps<T extends Named> = Pick<ComponentProps<typeof ComboboxInput>, "id" | "placeholder" | "onBlur" | "aria-invalid"> & {
    /** Calls, through `useServerAction`, the Server Action that finds people by name; it answers with only the fields `children` shows */
    search: (text: string) => Promise<ActionResult<T[]>>;
    /** The person in the field; always null in a picker that hands each one over and starts again */
    value: T | null;
    onChoose: (person: T | null) => void;
    /** Said when the search worked and found nobody */
    emptyMessage: string;
    /** The text field, where a form takes the focus for its error */
    ref?: (field: HTMLInputElement | null) => void;
    /** How a person looks in the list (default: their name) */
    children?: (person: T) => ReactNode;
};

/** Finds and chooses a person of the Church by name, a page of matches at a time (never the whole list). */
export function PersonCombobox<T extends Named>({
    search,
    value,
    onChoose,
    emptyMessage,
    children = (person) => person.name,
    ref,
    ...input
}: PersonComboboxProps<T>) {
    const t = useTranslations("Common");
    const { state, error, retry, rootProps } = usePersonSearch(search);
    const field = useRef<HTMLInputElement>(null);
    const tryAgain = useRef<HTMLButtonElement>(null);
    const messages = { searching: t("searching"), answered: emptyMessage, failed: error };
    return (
        <Combobox<T>
            {...rootProps}
            value={value}
            onValueChange={onChoose}
            itemToStringLabel={(person) => person.name}
            isItemEqualToValue={(a, b) => a.id === b.id}>
            <ComboboxInput
                {...input}
                ref={(element) => {
                    field.current = element;
                    ref?.(element);
                }}
                onKeyDown={(event) => {
                    if (event.key !== "Tab" || event.shiftKey || !tryAgain.current) return;
                    // Tab closes the list and moves on; while the search failed, it goes to the button in the list instead
                    event.preventDefault();
                    event.preventBaseUIHandler();
                    tryAgain.current.focus();
                }}
            />
            <ComboboxContent aria-busy={state === "searching"}>
                <ComboboxEmpty className="px-3">{messages[state]}</ComboboxEmpty>
                {state === "failed" && (
                    <div className="flex justify-center pb-2">
                        <Button
                            ref={tryAgain}
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                                // The button goes away with the error: the focus returns to the field, where typing goes on
                                field.current?.focus();
                                retry();
                            }}>
                            {t("tryAgain")}
                        </Button>
                    </div>
                )}
                <ComboboxList>
                    {(person: T) => (
                        <ComboboxItem key={person.id} value={person}>
                            {children(person)}
                        </ComboboxItem>
                    )}
                </ComboboxList>
            </ComboboxContent>
        </Combobox>
    );
}
