"use client";
import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ListTodoIcon, SendIcon, SquareIcon, XIcon } from "lucide-react";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useFocusWhenGone } from "@/hooks/use-focus-when-gone";
import { isComposing } from "@/lib/composing";
import { cn } from "@/lib/utils";
import { putBack, useDraft } from "./drafts";
import type { ChatAccess } from "./use-access";
import type { ChatAnnouncements } from "./use-announcements";
import type { ChatReply } from "./use-reply";
import { useVoiceNote, VoiceNoteButton, VoiceNoteStatus } from "./voice-note-button";

const subjectKeys = { service: "thisService", ministry: "thisMinistry", schedule: "thisSchedule" } as const;

/** How long after a reply starts it can be stopped: a second press meant for Send still lands in the same place. */
const secondPress = 500;

/** Sends the message and, once the reply is on its way, stops it. The focus stays with the pair, or goes to the field. */
function SendOrStop({
    streaming,
    disabled,
    onStop,
    composerRef,
}: {
    streaming: ChatReply["streaming"];
    /** Nothing can be sent now */
    disabled: boolean;
    onStop: () => void;
    composerRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
    const stop = React.useRef<HTMLButtonElement>(null);
    const started = streaming?.replyId;
    const [stoppable, setStoppable] = React.useState<string | null>(null);
    React.useEffect(() => {
        if (!started) return;
        const timer = setTimeout(() => setStoppable(started), secondPress);
        return () => clearTimeout(timer);
    }, [started]);
    return started && stoppable === started ? (
        <StopButton ref={stop} onStop={onStop} composerRef={composerRef} />
    ) : (
        <SendButton pending={!!streaming} disabled={disabled} next={() => stop.current} />
    );
}

function SendButton({ pending, disabled, next }: { pending: boolean; disabled: boolean; next: () => HTMLElement | null }) {
    const t = useTranslations("AssistantChat");
    const button = React.useRef<HTMLButtonElement>(null);
    useFocusWhenGone(button, next);
    return (
        <PendingButton ref={button} type="submit" size="icon" aria-label={t("send")} pending={pending} disabled={disabled && !pending}>
            <SendIcon aria-hidden="true" />
        </PendingButton>
    );
}

function StopButton({
    ref,
    onStop,
    composerRef,
}: {
    ref: React.RefObject<HTMLButtonElement | null>;
    onStop: () => void;
    composerRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
    const t = useTranslations("AssistantChat");
    useFocusWhenGone(ref, () => composerRef.current);
    return (
        <Button ref={ref} type="button" variant="destructive" size="icon" aria-label={t("stop")} onClick={onStop}>
            <SquareIcon aria-hidden="true" />
        </Button>
    );
}

/** Something about the next message, shown above the field and told once to a screen reader as it appears. */
function Notice({ say, text, className }: { say: Say; text: string; className?: string }) {
    const tell = React.useEffectEvent(() => say(text));
    React.useEffect(() => tell(), []);
    return <p className={cn("mb-2 text-sm", className ?? "text-muted-foreground")}>{text}</p>;
}
type Say = ChatAnnouncements["actions"]["say"];
const callout = "rounded-lg bg-secondary px-2.5 py-1.5 text-secondary-foreground";

const secondsTo = (until: number) => Math.max(1, Math.ceil((until - Date.now()) / 1000));

/** The wait before the next message, counted down. A screen reader hears it once, not at each second. */
function WaitNotice({ say, until }: { say: Say; until: number }) {
    const t = useTranslations("AssistantChat");
    const [seconds, setSeconds] = React.useState(() => secondsTo(until));
    React.useEffect(() => {
        const timer = setInterval(() => setSeconds(secondsTo(until)), 1000);
        return () => clearInterval(timer);
    }, [until]);
    return <Notice say={say} className={callout} text={t("wait", { seconds })} />;
}

/** Where the Person writes, or dictates, the next message. Its draft is of the conversation on screen. */
export function Composer({
    access,
    say,
    reply,
    name,
    composerRef,
}: {
    access: ChatAccess;
    say: Say;
    reply: ChatReply;
    name: string;
    composerRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
    const t = useTranslations("AssistantChat");
    const format = useFormatter();
    const { drafts, draftId, streaming, context, onReplyEnd, actions } = reply;
    const { text, reviewing, unsent } = useDraft(drafts, draftId);
    const { blockedUntil: blocked, waitUntil, support, voice, caps } = access;
    const paused = !!blocked || waitUntil !== null;
    const tasks = useTranslations("AssistantTasks");
    /** Sent during a reply: the message stays in the composer and goes when the reply ends, unless it is edited */
    const [waiting, setWaiting] = React.useState(false);
    const dispatch = (content: string, background = false) => {
        drafts.set(draftId, (draft) => ({ ...draft, text: "", reviewing: false }));
        setWaiting(false);
        void actions.send(content, background);
    };
    const submit = (background = false) => {
        const content = text.trim();
        if (!content || paused) return;
        if (streaming) setWaiting(true);
        else dispatch(content, background);
    };
    const proceed = React.useEffectEvent((settled: boolean) => {
        // After a reply that did not finish the Person chooses: try it again, or send this.
        if (settled && !paused) dispatch(text.trim());
        else setWaiting(false);
    });
    React.useEffect(() => {
        if (waiting) return onReplyEnd((settled) => proceed(settled));
    }, [waiting, onReplyEnd]);
    // The recording may have begun before its conversation was created: the transcript goes to the one on screen now.
    const current = React.useRef(draftId);
    React.useLayoutEffect(() => void (current.current = draftId), [draftId]);
    const note = useVoiceNote(access, (transcript) => {
        drafts.set(current.current, (draft) => ({
            ...draft,
            text: draft.text.trim() ? draft.text.trimEnd() + " " + transcript : transcript,
            reviewing: true,
        }));
        // A waiting message it joins changed: the Person reviews it before it goes.
        setWaiting(false);
        composerRef.current?.focus();
    });
    const subject = context ? t("about", { subject: t(subjectKeys[context.subject]) }) : null;
    return (
        <form
            method="post"
            aria-label={t("composer", { name })}
            className="border-t bg-card p-2.5"
            onSubmit={(event) => {
                event.preventDefault();
                submit();
            }}>
            {blocked && (
                <Notice
                    say={say}
                    className={callout}
                    text={[
                        t("blocked", { name, time: format.dateTime(new Date(blocked), "tableTime") }),
                        ...(support ? [t("support", { support })] : []),
                    ].join(" ")}
                />
            )}
            {waitUntil !== null && !blocked && <WaitNotice key={waitUntil} say={say} until={waitUntil} />}
            {reviewing && !blocked && <Notice say={say} text={t("reviewTranscript")} />}
            {unsent && (
                <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-lg bg-secondary px-2.5 py-1.5 text-sm text-secondary-foreground">
                    <div className="min-w-0 basis-full">
                        <Notice say={say} className="mb-0 font-medium" text={t("unsent")} />
                        <p className="line-clamp-3 wrap-anywhere whitespace-pre-wrap">{unsent}</p>
                    </div>
                    <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => {
                            drafts.set(draftId, putBack);
                            // A waiting message it joins changed: the Person reviews it before it goes.
                            setWaiting(false);
                            composerRef.current?.focus();
                        }}>
                        {t("putBack")}
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                            drafts.set(draftId, (draft) => ({ ...draft, unsent: "" }));
                            composerRef.current?.focus();
                        }}>
                        {t("discardUnsent")}
                    </Button>
                </div>
            )}
            {waiting && <Notice say={say} text={t("waiting", { name })} />}
            {voice && <VoiceNoteStatus note={note} />}
            {subject && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-secondary px-2.5 py-1 text-sm text-secondary-foreground">
                    <span>{subject}</span>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t("removeContext")}
                        onClick={() => actions.setContext(null)}>
                        <XIcon aria-hidden="true" />
                    </Button>
                </div>
            )}
            <div className="flex items-end gap-1.5">
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={!text.trim() || paused || !!streaming}
                    title={tasks("background")}
                    aria-label={tasks("background")}
                    onClick={() => submit(true)}>
                    <ListTodoIcon aria-hidden="true" />
                </Button>
                <Textarea
                    ref={composerRef}
                    aria-label={t("composer", { name })}
                    value={text}
                    maxLength={caps.maxCharacters}
                    onChange={(event) => {
                        const { value } = event.target;
                        drafts.set(draftId, (draft) => ({ ...draft, text: value }));
                        setWaiting(false);
                    }}
                    onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey && !isComposing(event)) {
                            event.preventDefault();
                            submit();
                        }
                    }}
                    enterKeyHint="send"
                    rows={1}
                    placeholder={t("placeholder", { name })}
                    className="max-h-40 min-h-12 resize-none bg-background text-base"
                />
                {/* It stays during a reply, so a recording under way can always be stopped. */}
                {voice && <VoiceNoteButton note={note} disabled={paused} />}
                <SendOrStop
                    streaming={streaming}
                    disabled={!text.trim() || paused}
                    onStop={() => void actions.stop()}
                    composerRef={composerRef}
                />
            </div>
        </form>
    );
}
