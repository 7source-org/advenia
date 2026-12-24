import type { Field, FieldPath, FieldValues, UseFormReturn } from "react-hook-form";

/** A refused `ActionResult`, a `ConfirmResult` or an answer of `useApiRequest` or `useAuthRefusal`: they share this shape. */
export type FormRefusal = { error?: string; code?: string; fieldErrors?: Record<string, string[] | undefined> };

/**
 * Applies a refusal to a form: each error beside its field, the focus on the first of them, and what has no field on the
 * screen in the form's alert, above the button (`failureOf`). It goes away with the next attempt. Never a toast too.
 *
 * `fieldOfCode` says which field a service's code is about; `fieldErrors` already names its fields.
 *
 * @example
 * const result = await call(saveProfileAction, values);
 * if (!result.ok) return applyRefusal(form, result, { PHONE_INVALID: "phone" });
 */
export function applyRefusal<T extends FieldValues, Context, Output>(
    form: Pick<UseFormReturn<T, Context, Output>, "control" | "setError">,
    refusal: FormRefusal,
    fieldOfCode: Partial<Record<string, FieldPath<T>>> = {},
) {
    const errors = new Map<string, string>();
    for (const [name, messages] of Object.entries(refusal.fieldErrors ?? {})) if (messages?.[0]) errors.set(name, messages[0]);
    const field = refusal.code && fieldOfCode[refusal.code];
    if (field && refusal.error) errors.set(field, refusal.error);

    // React Hook Form keeps an error of a field that is not on the screen without a word: ask it which ones are, by the
    // control that takes the focus (a Controller's `field.ref`)
    const { _names, _fields } = form.control;
    const focusable = (name: string) => {
        const field = (_fields[name] as Field | undefined)?._f;
        return field?.mount && typeof field.ref?.focus === "function";
    };
    const shown = [..._names.mount].filter((name) => errors.has(name) && focusable(name)) as FieldPath<T>[];
    shown.forEach((name, index) => form.setError(name, { type: "refusal", message: errors.get(name) }, { shouldFocus: index === 0 }));

    for (const name of shown) errors.delete(name);
    const rest = errors.size > 0 ? [...new Set(errors.values())].join(" ") : refusal.error;
    if (rest && (errors.size > 0 || shown.length === 0)) form.setError("root.refusal", { type: refusal.code, message: rest });
}

/** What `applyRefusal` left for the form's alert: `<ActionFailure failure={failureOf(form)} />`. */
export function failureOf<T extends FieldValues, Context, Output>({ formState }: Pick<UseFormReturn<T, Context, Output>, "formState">) {
    const refusal = formState.errors.root?.refusal;
    return refusal && { error: refusal.message, code: refusal.type?.toString() };
}
