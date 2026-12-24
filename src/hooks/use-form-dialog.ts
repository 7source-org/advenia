import { useState } from "react";

/**
 * Open state of a dialog that edits a record, its own or, given `controlled`, its parent's. Its form is a component of its
 * own inside `DialogContent`, with `key={opening}`: each opening mounts a new one, even while the last is still fading out.
 * The form keeps the record and its version as they were then (`const [record] = useState(props.record)`), so a refresh of
 * the page never gives it a newer version than the values on screen.
 *
 * `FormDialog` (`src/components/form-dialog.tsx`) does this by itself, and asks before discarding what was typed.
 */
export function useFormDialog(controlled?: { open: boolean; onOpenChange: (open: boolean) => void }) {
    const [own, setOwn] = useState(false);
    const open = controlled?.open ?? own;
    const [last, setLast] = useState({ open, opening: 0 });
    if (open !== last.open) setLast({ open, opening: open ? last.opening + 1 : last.opening });
    return { open, opening: last.opening, onOpenChange: controlled?.onOpenChange ?? setOwn };
}
