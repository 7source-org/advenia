"use client";

import { createContext, use } from "react";

/** The id of the `FieldError` of the `Field` around, which its controls name when they are invalid. */
export const FieldErrorContext = createContext<string | undefined>(undefined);

type Described = { "aria-invalid"?: React.AriaAttributes["aria-invalid"]; "aria-describedby"?: string };

/** The `aria-describedby` of a control: its field's error first, while it is invalid, then what the caller gives. */
export function useErrorDescription({ "aria-invalid": invalid, "aria-describedby": given }: Described) {
    const error = use(FieldErrorContext);
    if (!error || !invalid || invalid === "false") return given;
    return given ? `${error} ${given}` : error;
}
