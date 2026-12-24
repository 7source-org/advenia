import { useRef, useState } from "react";
import { useStableActions } from "@/hooks/use-stable-actions";

/** Long enough for a screen reader that is still speaking */
const kept = 10_000;

/**
 * What the chat tells a screen reader once, as it happens. Each event is a new line of a region that is always on the page
 * (`Announcer`), so the same text twice is read twice, and nothing said before is read again.
 */
export function useAnnouncements() {
    const [said, setSaid] = useState<{ id: number; text: string }[]>([]);
    const last = useRef(0);
    const actions = useStableActions({
        say(text: string) {
            const id = ++last.current;
            setSaid((lines) => [...lines, { id, text }]);
            setTimeout(() => setSaid((lines) => lines.filter((line) => line.id !== id)), kept);
        },
    });
    return { said, actions };
}
export type ChatAnnouncements = ReturnType<typeof useAnnouncements>;
