import type { Combobox } from "@base-ui/react";
import { unstable_rethrow } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ActionResult } from "@/lib/action";

/** Typing pauses this long before searching, so each keystroke isn't a request */
const SEARCH_DELAY_MS = 250;

type Search<T> = {
    people: T[];
    state: "searching" | "answered" | "failed";
    /** Why it failed, in the person's language (null: no answer arrived at all) */
    error: string | null;
};

const searching = { people: [], state: "searching", error: null } satisfies Search<never>;

/**
 * The people a picker offers: everyone (first page) when it opens, then whoever matches the text typed. `search` is a
 * Server Action, so the name goes in no address, and answers with only the fields the picker shows. An answer that
 * arrives after a newer search is ignored. `rootProps` go to the `Combobox`.
 */
export function usePersonSearch<T>(search: (text: string) => Promise<ActionResult<T[]>>) {
    const [found, setFound] = useState<Search<T>>(searching);
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    // The latest search: what "Try again" repeats, and the only one whose answer is shown
    const latest = useRef({ text: "" });

    const stop = () => {
        clearTimeout(timer.current);
        latest.current = { text: "" };
    };
    useEffect(() => () => clearTimeout(timer.current), []);

    async function ask(request: { text: string }) {
        const result = await search(request.text).catch((error: unknown) => {
            unstable_rethrow(error);
            return null;
        });
        if (request !== latest.current) return;
        if (result?.ok) setFound({ people: result.data, state: "answered", error: null });
        else setFound({ people: [], state: "failed", error: result?.error ?? null });
    }

    function searchFor(text: string) {
        clearTimeout(timer.current);
        const request = { text };
        latest.current = request;
        timer.current = setTimeout(() => void ask(request), SEARCH_DELAY_MS);
    }

    return {
        ...found,
        retry: () => {
            setFound(searching);
            void ask((latest.current = { text: latest.current.text }));
        },
        rootProps: {
            items: found.people,
            // The server already filtered
            filter: null,
            // Base UI also reports the text it writes itself: the name of the person chosen, and none as the list closes
            onInputValueChange: (text: string, { reason }: Combobox.Root.ChangeEventDetails) => {
                if (reason !== "input-change") return;
                // The people of the last answer stay until the next one, unless it failed
                setFound((now) => ({ ...now, state: "searching", error: null }));
                searchFor(text);
            },
            onOpenChange: (open: boolean, { reason }: Combobox.Root.ChangeEventDetails) => {
                if (!open) return stop();
                // Opened by typing: that text is already being searched
                if (reason === "input-change") return;
                setFound(searching);
                searchFor("");
            },
        },
    };
}
