import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState, useTransition } from "react";

/** The fields a form edits, as the page read them, and their record's `updatedAt` (ISO) */
type PageRecord<T> = { values: T; version: string };

/** What it needs of a form: React Hook Form's own functions, or a few over a state where that library is not worth its weight. */
type PageForm<T> = {
    getValues(): T;
    /** New starting values, shown at once */
    reset(values: T, options: { keepErrors: boolean; keepFieldsRef: true }): void;
    setValue(name: keyof T & string, value: T[keyof T], options: { shouldDirty: true }): void;
};

const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);

/**
 * Keeps a form on a page in step with its record, each time the page is read again (`record`, from the props): a field nobody
 * touched here shows the new value, an edited one keeps what was typed. `version()` is what a save sends: the page's newest, unless
 * someone else changed a field being edited here. Then it stays the one the text was written over, so the save is refused.
 *
 * `stored(sent, saved)` after a save makes what the service kept the form's starting point; what was typed meanwhile stays.
 * `load()` reads the page again and discards what was typed: call it through `ask` of `useUnsavedChanges`; `onLoaded` then moves the focus.
 * The form's `defaultValues` are the record's values. For a dialog, `FormDialog` does its own.
 *
 * @example
 * const page = usePageRecord(form, { values: { note }, version }, () => form.setFocus("note"));
 * const result = await call(saveAction, id, values, page.version());
 * if (result.ok) page.stored(values, { values: { note: result.data.note }, version: result.data.version });
 */
export function usePageRecord<T extends Record<string, unknown>>(form: PageForm<T>, record: PageRecord<T>, onLoaded: () => void) {
    const router = useRouter();
    /** What the text on the screen was written over */
    const opened = useRef(record);
    const [loads, setLoads] = useState(0);
    const [loading, startLoading] = useTransition();
    const loaded = useRef(loads);

    /** Starts the form from `next`, with what is typed in the `edited` fields kept over it. */
    function startFrom(next: PageRecord<T>, edited: string[], keepErrors: boolean) {
        const typed = form.getValues();
        opened.current = next;
        // The controls stay the same ones: without `keepFieldsRef` none could take the focus until the next render
        form.reset(next.values, { keepErrors, keepFieldsRef: true });
        for (const name of edited) form.setValue(name as keyof T & string, typed[name as keyof T], { shouldDirty: true });
    }

    const editedSince = (values: T) => {
        const typed = form.getValues();
        return Object.keys(values).filter((name) => !same(typed[name], values[name]));
    };

    // After every render: a field typed back to what it was takes the page's value too
    useLayoutEffect(() => {
        if (loaded.current !== loads) {
            loaded.current = loads;
            startFrom(record, [], false);
            onLoaded();
            return;
        }
        const { values, version } = opened.current;
        // ISO dates sort as text. The page is behind for a moment after a save
        if (record.version <= version) return;
        const edited = editedSince(values);
        const changedByOther = edited.filter((name) => !same(record.values[name], values[name]));
        if (changedByOther.length === 0) return startFrom(record, edited, false);
        const next = { ...record.values };
        for (const name of changedByOther) next[name as keyof T] = values[name as keyof T];
        if (!same(next, values)) startFrom({ values: next, version }, edited, true);
    });

    return {
        version: () => opened.current.version,
        stored(sent: Partial<T>, saved: { values: Partial<T>; version: string }) {
            const edited = editedSince({ ...opened.current.values, ...sent });
            startFrom({ values: { ...opened.current.values, ...saved.values }, version: saved.version }, edited, false);
        },
        loading,
        load() {
            startLoading(() => {
                router.refresh();
                // In the same transition: the form starts again together with the record the page read
                setLoads((count) => count + 1);
            });
        },
    };
}
