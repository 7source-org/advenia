import { useState } from "react";

/**
 * What the page read, or the service's newer answer to something done here, until the page is read again. Not for what a person
 * is typing, which a refresh must not lose (`usePageForm`).
 *
 * @example
 * const [authorization, setAnswered] = usePageValue(props.authorization);
 * const result = await call(saveAction, id, values);
 * if (result.ok) setAnswered(result.data);
 */
export function usePageValue<T>(fromPage: T): [T, (answered: T) => void] {
    const [read, setRead] = useState(fromPage);
    const [value, setValue] = useState(fromPage);
    if (read === fromPage) return [value, (answered) => setValue(() => answered)];
    setRead(() => fromPage);
    setValue(() => fromPage);
    return [fromPage, (answered) => setValue(() => answered)];
}
