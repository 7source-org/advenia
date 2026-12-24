"use client";
import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { CheckIcon, CopyIcon, RotateCcwIcon, ThumbsDownIcon, ThumbsUpIcon } from "lucide-react";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { useFocusWhenGone } from "@/hooks/use-focus-when-gone";
import { cn } from "@/lib/utils";
import { AssistantBlocks } from "./assistant-blocks";
import { ConfirmationCard } from "./assistant-confirmation";
import type { ChatMessage } from "./chat-api";
import type { ChatReply } from "./use-reply";

type Props = {
    message: ChatMessage;
    name: string;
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
 * A message of the log. Memoized because a reply renders the log up to once a frame, with up to 100 messages and their
 * tables: only the message that changed renders (measured in `assistant-workspace.test.tsx`: 1 instead of all).
 */
export const MessageBubble = React.memo(function MessageBubble({ message, name, retryable, actions, composerRef }: Props) {
    const t = useTranslations("AssistantChat");
    const format = useFormatter();
    const [copied, setCopied] = React.useState(false);
    const assistant = message.role === "assistant";
    const author = assistant ? name : t("you");
    const time = format.dateTime(new Date(message.createdAt), { timeStyle: "short" });
    const finished = assistant && message.status !== "streaming";
    if (assistant && !message.content && !message.blocks.length && message.status === "streaming") return null;
    return (
        <article aria-label={`${author} · ${time}`} className={cn("flex flex-col gap-1", assistant ? "items-start" : "items-end")}>
            <div
                className={cn(
                    "max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed",
                    assistant ? "border bg-card text-card-foreground" : "bg-primary text-primary-foreground",
                )}>
                <p
                    className={cn(
                        "mb-0.5 flex items-center gap-1.5 text-xs",
                        assistant ? "text-muted-foreground" : "text-primary-foreground",
                    )}>
                    <span className="font-semibold">{author}</span>
                    <span aria-hidden="true">·</span>
                    <span>{time}</span>
                </p>
                {message.content && <p className="whitespace-pre-wrap">{message.content}</p>}
                {message.restricted && <p className="text-muted-foreground italic">{t("restricted")}</p>}
                <AssistantBlocks blocks={message.blocks} confirmation={(block) => <ConfirmationCard id={block.id} title={block.title} />} />
            </div>
            {assistant && (message.status === "interrupted" || message.status === "stopped") && (
                <div role="status" className="flex flex-wrap items-center gap-2 pl-1 text-xs text-muted-foreground">
                    <span>{message.status === "stopped" ? t("stopped") : t("interrupted")}</span>
                    {retryable && <RetryButton composerRef={composerRef} onRetry={() => void actions.retry(message.id)} />}
                </div>
            )}
            {finished && message.content && (
                <div className="flex items-center gap-0.5 pl-1">
                    <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        aria-label={copied ? t("copied") : t("copyLabel")}
                        onClick={() => {
                            void navigator.clipboard.writeText(message.content).then(() => setCopied(true));
                        }}>
                        {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
                        <span>{copied ? t("copied") : t("copy")}</span>
                    </Button>
                    <Rating message={message} actions={actions} />
                </div>
            )}
        </article>
    );
});
