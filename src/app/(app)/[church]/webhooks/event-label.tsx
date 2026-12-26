import { useTranslations } from "next-intl";
import type { WebhookEventType } from "@/lib/webhooks/events";

/** Event type (technical id, same in every language) + what it means, translated. */
export function EventLabel({ type }: { type: WebhookEventType }) {
    const t = useTranslations("Webhooks.eventTypes");
    return (
        <span>
            <code translate="no" className="text-xs">
                {type}
            </code>{" "}
            <span className="text-muted-foreground">{t(type)}</span>
        </span>
    );
}
