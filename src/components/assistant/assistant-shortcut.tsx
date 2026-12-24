"use client";
import { useTranslations } from "next-intl";
import { SparklesIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { preloadChat } from "./load-chat";
import type { AttachedContext } from "./use-assistant-chat";

/** Opens the assistant about something on screen; the launcher of the page's Church answers it. */
export const assistantEvent = "advenia:assistant";
export type AssistantRequest = { context: AttachedContext };

/**
 * "Ask <name>" on a screen about a Service, Schedule or Ministry. The server checks the ids against what the person may
 * see before using them; the page shows it only when the person may chat with the assistant there.
 */
export function AssistantShortcut({ name, context }: { name: string; context: AttachedContext }) {
    const t = useTranslations("AssistantChat");
    return (
        <Button
            type="button"
            variant="outline"
            size="sm"
            onPointerEnter={preloadChat}
            onFocus={preloadChat}
            onClick={() => window.dispatchEvent(new CustomEvent<AssistantRequest>(assistantEvent, { detail: { context } }))}>
            <SparklesIcon aria-hidden="true" />
            {t("ask", { name })}
        </Button>
    );
}
