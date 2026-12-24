import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import { usePrivateRead } from "@/hooks/use-private-read";

/** One read a minute for each total: it only hints at what waits, and opening the chat reads it all at once. */
const every = 60_000;

function subscribe(onChange: () => void) {
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
}
const isVisible = () => document.visibilityState !== "hidden";
const useTabVisible = () => useSyncExternalStore(subscribe, isVisible, () => true);

type Page = { pagination: { total: number } };

/**
 * What awaits the Person while the chat is `closed`: confirmations and active tasks, as `useAssistantChat` counts them
 * (`attention`). Only the two totals are read, and only in a visible tab. `known` is the count of a chat that was
 * opened before: it shows until the totals arrive. They are read again when it changes, or when a reply that went on after
 * closing ends (`ended` counts them), since it may have left something to approve.
 */
export function useAttentionCount(linkId: string, closed: boolean, known: number | undefined, ended: number | undefined) {
    const enabled = useTabVisible() && closed;
    const scope = { linkId };
    const base = `/api/v1/me/assistant/${linkId}`;
    // The server looks again at each confirmation it lists, so a whole page of them is asked for
    const confirmations = usePrivateRead<Page>(scope, `${base}/confirmations?status=open&pageSize=50`, { enabled, every });
    const tasks = usePrivateRead<Page>(scope, `${base}/tasks?active=true&pageSize=1`, { enabled, every });

    const forget = useEffectEvent(() => {
        confirmations.forget();
        tasks.forget();
    });
    useEffect(() => {
        if (known !== undefined) forget();
    }, [known, ended]);

    if (confirmations.denied || tasks.denied) return 0;
    if (!confirmations.data || !tasks.data) return known ?? 0;
    return confirmations.data.pagination.total + tasks.data.pagination.total;
}
