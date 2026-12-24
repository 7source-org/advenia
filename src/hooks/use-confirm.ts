import { useState, useTransition } from "react";
import { useServerAction } from "@/hooks/use-server-action";

/** How a confirmed act ended; a Server Action's `ActionResult` is one. */
export type ConfirmResult =
    | { ok: true }
    /** Refused: the dialog stays open and shows `error`; without one, it stays as it is, asking something new */
    | Refusal;

export type Refusal = { ok: false; error?: string; code?: string; fieldErrors?: Record<string, string[] | undefined> };

/**
 * The life of a confirmation dialog, one place for `ConfirmDialog` and `TypedConfirmDialog`: it can't be closed while the
 * act runs, closes once done, and after a refusal stays open with the error. An act that never got an answer is a refusal
 * too (`useServerAction`).
 */
export function useConfirm(open: boolean, onOpenChange: (open: boolean) => void) {
    const call = useServerAction();
    const [failure, setFailure] = useState<Refusal>();
    const [pending, startTransition] = useTransition();
    // The act may close the dialog itself and still be refused: that error must not wait for the next question
    if (!open && failure) setFailure(undefined);

    function change(next: boolean) {
        if (!pending) onOpenChange(next);
    }

    function confirm(act: () => Promise<ConfirmResult>) {
        setFailure(undefined);
        startTransition(async () => {
            const result = await call(act);
            if (result.ok) onOpenChange(false);
            else setFailure(result);
        });
    }

    return { pending, failure, change, confirm };
}
