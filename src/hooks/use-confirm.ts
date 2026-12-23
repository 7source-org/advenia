import { useState, useTransition } from "react";

/** How a confirmed act ended; a Server Action's `ActionResult` is one. */
export type ConfirmResult =
    | { ok: true }
    /** Refused: the dialog stays open and shows `error`; without one, it stays as it is, asking something new */
    | { ok: false; error?: string };

/**
 * The life of a confirmation dialog, one place for `ConfirmDialog` and `TypedConfirmDialog`: it can't be closed while the
 * act runs, closes once done, and after a refusal stays open with the error.
 */
export function useConfirm(open: boolean, onOpenChange: (open: boolean) => void) {
    const [error, setError] = useState<string>();
    const [pending, startTransition] = useTransition();
    // The act may close the dialog itself and still be refused: that error must not wait for the next question
    if (!open && error) setError(undefined);

    function change(next: boolean) {
        if (!pending) onOpenChange(next);
    }

    function confirm(act: () => Promise<ConfirmResult>) {
        setError(undefined);
        startTransition(async () => {
            const result = await act();
            if (result.ok) onOpenChange(false);
            else setError(result.error);
        });
    }

    return { pending, error, change, confirm };
}
