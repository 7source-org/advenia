"use client";

import { type ReactNode, useState } from "react";

/**
 * Keeps what the server rendered first for as long as the page is open, whatever a later refresh of it brings (the list
 * of Churches refreshes by itself while an import runs). Give it a `key` with what must still change it.
 */
export function KeptWhileOpen({ children }: { children: ReactNode }) {
    const [kept] = useState(children);
    return kept;
}
