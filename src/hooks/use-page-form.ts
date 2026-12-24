import type { FieldPath, FieldValues, UseFormReturn } from "react-hook-form";
import type { CurrentVersion } from "@/components/action-failure";
import { type PageRecord, usePageRecord } from "@/hooks/use-page-record";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import type { ActionResult } from "@/lib/action";
import { applyRefusal } from "@/lib/form-refusal";

/** The last save of each record, by its id: the next one waits for it, to go over the version it leaves */
const saving = new Map<string, Promise<unknown>>();

type PageFormOptions<T extends FieldValues> = {
    /** The field that takes the focus once the current version is loaded */
    focus: FieldPath<T>;
    /** Default `formState.isDirty`; give it when two ways of filling the form mean the same */
    dirty?: boolean;
    /** Which field a service's code is about, as in `applyRefusal` */
    fieldOfCode?: Partial<Record<string, FieldPath<T>>>;
};

/**
 * A form that stays on its page, such as a card of settings: a refresh updates its untouched fields and keeps the edited ones
 * (`usePageRecord`), leaving the page asks first, and a refusal keeps what was typed. Saving, changing tab or following a link of
 * the same page loses nothing. The form is never keyed by its record's version, and starts from the record's values
 * (`defaultValues`).
 *
 * Cards that edit the same record give its `id`: their saves go one at a time, each over the version the last one left.
 *
 * `save` sends over the right version, applies the answer to the form and gives it back; `kept` picks what the service kept out
 * of it. What discards the text in another way goes through `ask`.
 *
 * @example
 * const page = usePageForm(form, { id: churchId, values: { days }, version }, { focus: "days" });
 * const submit = async ({ days }: Values) => {
 *     const result = await page.save(
 *         (version) => call(saveDaysAction, churchId, days, version),
 *         ({ days, version }) => ({ values: { days }, version }),
 *     );
 *     if (result.ok) toast.success(t("saved"));
 * };
 * <ActionFailure failure={failureOf(form)} current={page.current} />
 * {page.question}
 */
export function usePageForm<T extends FieldValues, Context, Output, V extends string | undefined = string>(
    form: UseFormReturn<T, Context, Output>,
    record: PageRecord<T, V>,
    { focus, dirty = form.formState.isDirty, fieldOfCode }: PageFormOptions<T>,
) {
    const page = usePageRecord<T, V>(form as Parameters<typeof usePageRecord<T, V>>[0], record, () => form.setFocus(focus));
    const { ask, question } = useUnsavedChanges(dirty, { staysOnPage: true });
    const { id } = record;

    async function save<Data>(
        send: (version: V) => Promise<ActionResult<Data>>,
        kept: (data: Data) => { values: Partial<T>; version: V },
    ): Promise<ActionResult<Data>> {
        // A copy: a list of the form changes in place when more is typed before the answer
        const typed = structuredClone(form.getValues());
        const before = id && saving.get(id);
        const run = (async () => {
            await before;
            const result = await send(page.version());
            if (result.ok) page.stored(typed, kept(result.data));
            else applyRefusal(form, result, fieldOfCode);
            return result;
        })();
        if (!id) return run;
        // Whoever waits only needs its end; its failure is told where it was asked for
        const ended = run.then(
            () => undefined,
            () => undefined,
        );
        saving.set(id, ended);
        void ended.then(() => saving.get(id) === ended && saving.delete(id));
        return run;
    }

    const current: CurrentVersion = { load: () => ask(page.load), loading: page.loading };
    return { save, ask, current, question };
}
