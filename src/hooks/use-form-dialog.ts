import { useState } from "react";

/**
 * Open state of a dialog that edits a record. Its form is a component of its own inside `DialogContent`, with
 * `key={opening}`: each opening mounts a new one, even while the last is still fading out. The form keeps the record and its
 * version as they were then (`const [record] = useState(props.record)`), so a refresh of the page never gives it a newer
 * version than the values on screen.
 */
export function useFormDialog() {
    const [{ open, opening }, setState] = useState({ open: false, opening: 0 });
    const onOpenChange = (next: boolean) => setState((now) => ({ open: next, opening: next && !now.open ? now.opening + 1 : now.opening }));
    return { open, opening, onOpenChange };
}
