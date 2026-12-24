"use client";
import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ArrowDownIcon } from "lucide-react";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { useFocusWhenGone } from "@/hooks/use-focus-when-gone";
import { useFollowEnd } from "@/hooks/use-follow-end";
import { AssistantSymbol } from "./assistant-symbol";
import { MessageBubble } from "./message-bubble";
import type { AssistantChat } from "./use-assistant-chat";
import { useMessages } from "./use-messages";

/** Today in the reader's zone, as `table` writes it: what tells a message from another day. It moves on at midnight. */
function useToday() {
    const format = useFormatter();
    const today = () => format.dateTime(new Date(), "table");
    const [day, setDay] = React.useState(today);
    const look = React.useEffectEvent(() => setDay(today()));
    React.useEffect(() => {
        const timer = setInterval(() => look(), 60_000);
        return () => clearInterval(timer);
    }, []);
    return day;
}

type PlaceProps = {
    log: React.RefObject<HTMLElement | null>;
    /** The button that asks for earlier messages */
    asker: React.RefObject<HTMLElement | null>;
    /** The oldest message shown */
    oldest: string | undefined;
    children: React.ReactNode;
};
type Place = { reading: Element; top: number; next: Element | null };

/**
 * Keeps the message being read where it is on screen as earlier ones enter above it, which not every browser does. If the
 * focus was on the button that asked for them, it goes to the first new one, the closest to what was read. A class: only
 * `getSnapshotBeforeUpdate` sees the page just before it changes.
 */
class KeepPlace extends React.Component<PlaceProps> {
    getSnapshotBeforeUpdate(before: PlaceProps): Place | null {
        const log = this.props.log.current;
        if (!log || !before.oldest || before.oldest === this.props.oldest) return null;
        const { top } = log.getBoundingClientRect();
        const messages = [...log.querySelectorAll("article")];
        const reading = messages.find((message) => message.getBoundingClientRect().bottom > top) ?? messages[0];
        if (!reading) return null;
        const asked = this.props.asker.current?.contains(document.activeElement);
        return { reading, top: reading.getBoundingClientRect().top, next: (asked && messages[0]) || null };
    }
    componentDidUpdate(_props: PlaceProps, _state: unknown, place: Place | null) {
        const log = this.props.log.current;
        if (!place || !log) return;
        if (place.reading.isConnected) log.scrollTop += place.reading.getBoundingClientRect().top - place.top;
        const added = place.next?.previousElementSibling;
        if (added instanceof HTMLElement && added.matches("article")) added.focus({ preventScroll: true });
    }
    render() {
        return this.props.children;
    }
}

/** Floats over the end of the log while the reader is away from it. */
function LatestButton({ onClick, log }: { onClick: () => void; log: React.RefObject<HTMLElement | null> }) {
    const t = useTranslations("AssistantChat");
    const button = React.useRef<HTMLButtonElement>(null);
    useFocusWhenGone(button, () => log.current);
    return (
        <Button
            ref={button}
            type="button"
            variant="secondary"
            size="sm"
            className="absolute bottom-2 left-1/2 -translate-x-1/2 border shadow-md"
            onClick={onClick}>
            <ArrowDownIcon aria-hidden="true" />
            {t("latest")}
        </Button>
    );
}

/**
 * The messages of the conversation on screen, which it reads by itself: a reply in progress writes there, and only this
 * renders with each piece. Mount it anew for another conversation.
 */
export function MessageLog({
    chat,
    name,
    title,
    composerRef,
}: {
    chat: AssistantChat;
    name: string;
    title: string;
    composerRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
    const t = useTranslations("AssistantChat");
    const today = useToday();
    const { linkId, access, conversations, reply } = chat;
    const { activeId, unavailable } = conversations;
    const { streaming, sent } = reply;
    const { messages, denied, error, isLoading, ...earlier } = useMessages(linkId, activeId, !!streaming);
    const failed = !!error && !denied && !earlier.first;
    const { fail } = access.actions;
    React.useEffect(() => {
        if (failed) fail(error);
        // Told once, and not at each attempt
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [failed, fail]);

    const asker = React.useRef<HTMLButtonElement>(null);
    const { area: log, content, away, toEnd, onScroll } = useFollowEnd();
    // Who sends a message wants to see it, and its reply.
    const seen = React.useRef(sent);
    React.useLayoutEffect(() => {
        if (seen.current !== sent) toEnd();
        seen.current = sent;
    }, [sent, toEnd]);

    const latestId = messages.at(-1)?.id;
    return (
        <div className="relative flex min-h-0 flex-1 flex-col">
            {/* Not live: replies stream piece by piece, and the finished reply is announced once instead (`Announcer`). */}
            <div
                ref={log}
                role="log"
                aria-label={t("log", { title })}
                aria-live="off"
                aria-busy={isLoading}
                // So the arrow keys can read back in it
                tabIndex={0}
                onScroll={onScroll}
                className="flex flex-1 flex-col overflow-y-auto overscroll-contain outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                <div ref={content} className="flex shrink-0 grow flex-col gap-3 p-3.5">
                    {messages.length === 0 && !streaming && !isLoading && (
                        <div className="m-auto flex max-w-xs flex-col items-center gap-2 text-center">
                            <AssistantSymbol className="size-10" />
                            <p className="text-sm text-muted-foreground">
                                {unavailable || denied ? t("conversationGone") : t("empty", { name })}
                            </p>
                        </div>
                    )}
                    <KeepPlace log={log} asker={asker} oldest={messages[0]?.id}>
                        {earlier.hasMore && (
                            <div className="flex flex-col items-center gap-1.5">
                                {earlier.failed && <p className="text-xs text-muted-foreground">{t("earlierFailed")}</p>}
                                <PendingButton
                                    ref={asker}
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    pending={earlier.adding}
                                    onClick={earlier.more}>
                                    {t("earlier")}
                                </PendingButton>
                            </div>
                        )}
                        {messages.map((message) => (
                            <MessageBubble
                                key={message.id}
                                message={message}
                                name={name}
                                today={today}
                                retryable={message.id === latestId && !streaming}
                                actions={reply.actions}
                                composerRef={composerRef}
                            />
                        ))}
                    </KeepPlace>
                    {streaming && !messages.some((m) => m.id === streaming.replyId && m.content) && (
                        <p className="text-xs text-muted-foreground">{t("writing", { name })}</p>
                    )}
                </div>
            </div>
            {away && <LatestButton onClick={toEnd} log={log} />}
        </div>
    );
}
