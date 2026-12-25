import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useStableActions } from "@/hooks/use-stable-actions";
import { type ChatApi, ChatApiError } from "./chat-api";
import type { ChatLink } from "./chat-link";

/** What the Person may do in the chat now: its caps, a pause after unrelated requests and a wait after too many. */
export function useAccess(link: ChatLink, api: ChatApi) {
    const { name, support, voice, caps } = link;
    const errors = useTranslations("Errors");
    const t = useTranslations("AssistantChat");
    const [blockedUntil, setBlockedUntil] = useState(link.blockedUntil);
    // A page refreshed by the server brings the Link's current pause (adjusted while rendering, not in an effect).
    const [served, setServed] = useState(link.blockedUntil);
    if (served !== link.blockedUntil) {
        setServed(link.blockedUntil);
        setBlockedUntil(link.blockedUntil);
    }
    /** When the wait after the Link's limit per minute ends (epoch ms), while it lasts */
    const [waitUntil, setWaitUntil] = useState<number | null>(null);
    // The pause ends on its own at its release time, and a wait after its seconds.
    useEffect(() => {
        if (!blockedUntil) return;
        const timer = setTimeout(() => setBlockedUntil(null), Math.max(0, Date.parse(blockedUntil) - Date.now()));
        return () => clearTimeout(timer);
    }, [blockedUntil]);
    useEffect(() => {
        if (waitUntil === null) return;
        const timer = setTimeout(() => setWaitUntil(null), Math.max(0, waitUntil - Date.now()));
        return () => clearTimeout(timer);
    }, [waitUntil]);

    /** Tells the Person what failed, in the place where it belongs. */
    function fail(error: unknown) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        // A pause shows as a notice above the composer, with its release time.
        if (error instanceof ChatApiError && error.code === "AI_BLOCKED" && error.details?.until)
            return setBlockedUntil(error.details.until);
        // So does a wait after too many requests in a minute, for its seconds.
        if (error instanceof ChatApiError && error.code === "AI_RATE_LIMITED" && error.details?.retryAfter)
            return setWaitUntil(Date.now() + error.details.retryAfter * 1000);
        const key = ("codes." + (error instanceof ChatApiError ? error.code : "")) as Parameters<typeof errors.has>[0];
        toast.error(errors.has(key) ? errors(key) : t("failed", { name }));
    }
    const actions = useStableActions({
        fail,
        /** A counted request may have started a pause. */
        refresh: () =>
            api
                .access()
                .then((state) => setBlockedUntil(state.blockedUntil))
                .catch(() => undefined),
        /** The transcript of a recorded voice note, or null when it could not be transcribed (the reason is shown). */
        transcribe: (audio: Blob, seconds: number) =>
            api.transcribe(audio, seconds).catch((error: unknown) => {
                fail(error);
                return null;
            }),
    });
    return { name, support, voice, caps, blockedUntil, waitUntil, actions };
}
export type ChatAccess = ReturnType<typeof useAccess>;
