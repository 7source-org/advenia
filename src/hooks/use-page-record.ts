import { useRouter } from "next/navigation";
import { type RefObject, useLayoutEffect, useRef, useState, useTransition } from "react";

type Version = string | undefined;

/** The fields a form edits, as the page read them */
export type PageRecord<T, V extends Version = string> = {
    values: T;
    /** Their record's `updatedAt` (ISO); `undefined` when it has none, as a person's own preferences: the last save wins */
    version: V;
    /**
     * The record's own id, when several forms of the page edit it, each with fields of its own: a save of one is no change by
     * someone else to the others
     */
    id?: string;
};

/** What the text of each form on the screen was written over, by the id of the record they share */
const sharing = new Map<string, Set<RefObject<{ version: Version }>>>();

/** A save goes through only over the version it names, so nothing but its own form's fields changed between the two. */
function tellOthers(id: string, from: Version, to: Version) {
    for (const opened of sharing.get(id) ?? []) if (opened.current.version === from) opened.current = { ...opened.current, version: to };
}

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
 * someone else changed a field being edited here. Then it stays the one the text was written over, so the save is refused. The same
 * value typed here and saved there is no conflict.
 *
 * `stored(sent, saved)` after a save makes what the service kept the form's starting point; what was typed meanwhile stays.
 * `load()` reads the page again and discards what was typed: call it through `ask` of `useUnsavedChanges`; `onLoaded` then moves the focus.
 * The form's `defaultValues` are the record's values. A form uses it through `usePageForm`; a dialog has `FormDialog`, which does
 * its own.
 *
 * @example
 * const page = usePageRecord(form, { values: { note }, version }, () => form.setFocus("note"));
 * const result = await call(saveAction, id, values, page.version());
 * if (result.ok) page.stored(values, { values: { note: result.data.note }, version: result.data.version });
 */
export function usePageRecord<T extends Record<string, unknown>, V extends Version = string>(
    form: PageForm<T>,
    record: PageRecord<T, V>,
    onLoaded: () => void,
) {
    const router = useRouter();
    /** What the text on the screen was written over */
    const opened = useRef(record);
    const [loads, setLoads] = useState(0);
    const [loading, startLoading] = useTransition();
    const loaded = useRef(loads);
    const over = useRef(record.version);
    const read = useRef(record.values);
    const { id } = record;

    useLayoutEffect(() => {
        if (!id) return;
        const forms = sharing.get(id) ?? new Set();
        sharing.set(id, forms.add(opened));
        return () => {
            forms.delete(opened);
            if (forms.size === 0) sharing.delete(id);
        };
    }, [id]);

    /** Starts the form from `next`, with what is typed in the `edited` fields kept over it. */
    function startFrom(next: PageRecord<T, V>, edited: string[], keepErrors: boolean) {
        // A copy: the form's own lists change in place as it starts again
        const typed = structuredClone(form.getValues());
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
            read.current = record.values;
            startFrom(record, [], false);
            onLoaded();
            return;
        }
        const { values, version } = opened.current;
        const edited = editedSince(values);
        if (record.version === undefined || version === undefined) {
            if (same(record.values, read.current)) return;
            read.current = record.values;
            return startFrom(record, edited, false);
        }
        // ISO dates sort as text. The page is behind for a moment after a save
        if (record.version <= version) return;
        const typed = form.getValues();
        const changedByOther = edited.filter((name) => !same(record.values[name], values[name]) && !same(record.values[name], typed[name]));
        if (changedByOther.length === 0) return startFrom(record, edited, false);
        const next = { ...record.values };
        for (const name of changedByOther) next[name as keyof T] = values[name as keyof T];
        if (!same(next, values)) startFrom({ values: next, version }, edited, true);
    });

    return {
        version: () => (over.current = opened.current.version),
        stored(sent: Partial<T>, saved: { values: Partial<T>; version: V }) {
            const edited = editedSince({ ...opened.current.values, ...sent });
            startFrom({ values: { ...opened.current.values, ...saved.values }, version: saved.version }, edited, false);
            if (id) tellOthers(id, over.current, saved.version);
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
