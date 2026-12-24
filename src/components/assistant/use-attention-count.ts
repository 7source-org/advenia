import { useEffect, useState } from "react";

const every = 15_000;

/** How many items of a list of the Link still ask something of the Person. */
async function total(path: string) {
    const response = await fetch(path, { cache: "no-store" });
    if (!response.ok) throw new Error(`${response.status}`);
    return ((await response.json()) as { pagination: { total: number } }).pagination.total;
}

/**
 * What awaits the Person before the chat is loaded: confirmations and active tasks, as `useAssistantChat` counts them
 * (`attention`). Reads nothing while `enabled` is false, and keeps the last count.
 */
export function useAttentionCount(linkId: string, enabled: boolean) {
    const [count, setCount] = useState(0);
    useEffect(() => {
        if (!enabled) return;
        let current = true;
        const base = `/api/v1/me/assistant/${linkId}`;
        const read = () =>
            // The server looks again at each confirmation it lists, so a whole page of them is asked for
            Promise.all([total(`${base}/confirmations?status=open&pageSize=50`), total(`${base}/tasks?active=true&pageSize=1`)])
                .then(([confirmations, tasks]) => void (current && setCount(confirmations + tasks)))
                .catch(() => undefined);
        void read();
        const timer = setInterval(() => void read(), every);
        return () => {
            current = false;
            clearInterval(timer);
        };
    }, [linkId, enabled]);
    return count;
}
