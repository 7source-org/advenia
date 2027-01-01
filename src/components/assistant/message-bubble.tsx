"use client";
import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { CheckIcon, CopyIcon, RotateCcwIcon, ThumbsDownIcon, ThumbsUpIcon } from "lucide-react";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { useCopy } from "@/hooks/use-copy";
import { useFocusWhenGone } from "@/hooks/use-focus-when-gone";
import { cn } from "@/lib/utils";
import { AssistantBlocks } from "./assistant-blocks";
import { ConfirmationCard } from "./assistant-confirmation";
import type { ChatMessage } from "./chat-api";
import type { ChatReply } from "./use-reply";

type Props = {
    message: ChatMessage;
    name: string;
    /** Today's date, as `table` writes it: a message from another day says its own */
    today: string;
    /** It is the last one, with no reply in progress */
    retryable: boolean;
    actions: ChatReply["actions"];
    composerRef: React.RefObject<HTMLTextAreaElement | null>;
};

/** Asks for the reply again. It goes away as the new one begins, and the focus goes to the composer. */
function RetryButton({ onRetry, composerRef }: { onRetry: () => void } & Pick<Props, "composerRef">) {
    const t = useTranslations("AssistantChat");
    const button = React.useRef<HTMLButtonElement>(null);
    useFocusWhenGone(button, () => composerRef.current);
    return (
        <Button ref={button} type="button" variant="outline" size="xs" onClick={onRetry}>
            <RotateCcwIcon aria-hidden="true" />
            {t("retry")}
        </Button>
    );
}

const ratings = [
    { value: 1, label: "helpful", Icon: ThumbsUpIcon },
    { value: -1, label: "notHelpful", Icon: ThumbsDownIcon },
] as const;

/** What the Person thought of a reply. The buttons wait for each other: a rating is sent with the version it changes. */
function Rating({ message, actions }: Pick<Props, "message" | "actions">) {
    const t = useTranslations("AssistantChat");
    const [rating, setRating] = React.useState<1 | -1 | null>(null);
    return ratings.map(({ value, label, Icon }) => (
        <PendingButton
            key={value}
            type="button"
            variant={message.rating === value ? "secondary" : "ghost"}
            size="icon-xs"
            aria-label={t(label)}
            aria-pressed={message.rating === value}
            pending={rating === value}
            disabled={rating !== null && rating !== value}
            onClick={async () => {
                setRating(value);
                await actions.rate(message, value);
                setRating(null);
            }}>
            <Icon aria-hidden="true" />
        </PendingButton>
    ));
}

/**
 * A message of the log. Memoized because a reply renders the log up to once a frame, with hundreds of messages and
 * their tables: only the message that changed renders (measured in `assistant-workspace.test.tsx`: 1 instead of all).
 */
export const MessageBubble = React.memo(function MessageBubble({ message, name, today, retryable, actions, composerRef }: Props) {
    const t = useTranslations("AssistantChat");
    const tCommon = useTranslations("Common");
    const format = useFormatter();
    const { copied, failed, copy } = useCopy();
    const contentRef = React.useRef<HTMLParagraphElement>(null);
    const assistant = message.role === "assistant";
    const author = assistant ? name : t("you");
    const at = new Date(message.createdAt);
    const time = format.dateTime(at, "table") === today ? format.dateTime(at, { timeStyle: "short" }) : format.dateTime(at, "tableTime");
    const finished = assistant && message.status !== "streaming";
    if (assistant && !message.content && !message.blocks.length && message.status === "streaming") return null;
    return (
        <article
            aria-label={`${author} · ${time}`}
            tabIndex={-1}
            className={cn(
                "relative flex flex-col gap-1 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring",
                assistant ? "items-start" : "items-end",
            )}>
            <div
                className={cn(
                    "max-w-[90%] rounded-2xl wrap-anywhere px-3.5 py-2.5 text-base leading-relaxed",
                    assistant ? "border bg-card text-card-foreground" : "bg-primary text-primary-foreground",
                )}>
                <p
                    className={cn(
                        "mb-0.5 flex items-center gap-1.5 text-sm",
                        assistant ? "text-muted-foreground" : "text-primary-foreground",
                    )}>
                    <span className="font-semibold">{author}</span>
                    <span aria-hidden="true">·</span>
                    <span>{time}</span>
                </p>
                {message.content && (
                    <p ref={contentRef} className="whitespace-pre-wrap">
                        {message.content}
                    </p>
                )}
                {message.restricted && <p className="text-muted-foreground italic">{t("restricted")}</p>}
                <AssistantBlocks blocks={message.blocks} confirmation={(block) => <ConfirmationCard id={block.id} title={block.title} />} />
            </div>
            {assistant && (message.status === "interrupted" || message.status === "stopped") && (
                <div className="flex flex-wrap items-center gap-2 pl-1 text-sm text-muted-foreground">
                    <span>{message.status === "stopped" ? t("stopped") : t("interrupted")}</span>
                    {retryable && <RetryButton composerRef={composerRef} onRetry={() => void actions.retry(message.id)} />}
                </div>
            )}
            {finished && message.content && (
                <>
                    <div className="flex items-center gap-0.5 pl-1">
                        <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            aria-label={copied ? t("copied") : t("copyLabel")}
                            onClick={() => void copy(message.content, contentRef.current)}>
                            {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
                            <span>{copied ? t("copied") : t("copy")}</span>
                        </Button>
                        <Rating message={message} actions={actions} />
                    </div>
                    <p role="status" className={failed ? "pl-1 text-sm text-muted-foreground" : "sr-only"}>
                        {copied ? t("copied") : failed ? tCommon("copyFailed") : ""}
                    </p>
                </>
            )}
        </article>
    );
});
