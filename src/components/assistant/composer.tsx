"use client";
import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ListTodoIcon, SendIcon, SquareIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { isComposing } from "@/lib/composing";
import { putBack, useDraft } from "./drafts";
import type { ChatAccess } from "./use-access";
import type { ChatReply } from "./use-reply";
import { useVoiceNote, VoiceNoteButton, VoiceNoteStatus } from "./voice-note-button";

const subjectKeys = { service: "thisService", ministry: "thisMinistry", schedule: "thisSchedule" } as const;

/** Where the Person writes, or dictates, the next message. Its draft is of the conversation on screen. */
export function Composer({
    access,
    reply,
    name,
    composerRef,
}: {
    access: ChatAccess;
    reply: ChatReply;
    name: string;
    composerRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
    const t = useTranslations("AssistantChat");
    const format = useFormatter();
    const { drafts, draftId, streaming, context, onReplyEnd, actions } = reply;
    const { text, reviewing, unsent } = useDraft(drafts, draftId);
    const { blockedUntil: blocked, wait, support, voice, caps } = access;
    const paused = !!blocked || wait !== null;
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
                <p role="status" className="mb-2 rounded-lg bg-secondary px-2.5 py-1.5 text-xs text-secondary-foreground">
                    {t("blocked", { name, time: format.dateTime(new Date(blocked), "tableTime") })}
                    {support && " " + t("support", { support: support })}
                </p>
            )}
            {wait !== null && !blocked && (
                <p role="status" className="mb-2 rounded-lg bg-secondary px-2.5 py-1.5 text-xs text-secondary-foreground">
                    {t("wait", { seconds: wait })}
                </p>
            )}
            {reviewing && !blocked && (
                <p role="status" className="mb-2 text-xs text-muted-foreground">
                    {t("reviewTranscript")}
                </p>
            )}
            {unsent && (
                <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-lg bg-secondary px-2.5 py-1.5 text-xs text-secondary-foreground">
                    <div role="status" className="min-w-0 basis-full">
                        <p className="font-medium">{t("unsent")}</p>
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
            {waiting && (
                <p role="status" className="mb-2 text-xs text-muted-foreground">
                    {t("waiting", { name })}
                </p>
            )}
            {voice && <VoiceNoteStatus note={note} />}
            {subject && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-secondary px-2.5 py-1 text-xs text-secondary-foreground">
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
                    className="max-h-40 min-h-10 resize-none bg-background text-sm"
                />
                {/* It stays during a reply, so a recording under way can always be stopped. */}
                {voice && <VoiceNoteButton note={note} disabled={paused} />}
                {streaming ? (
                    <Button type="button" variant="destructive" size="icon" aria-label={t("stop")} onClick={() => void actions.stop()}>
                        <SquareIcon aria-hidden="true" />
                    </Button>
                ) : (
                    <Button type="submit" size="icon" aria-label={t("send")} disabled={!text.trim() || paused}>
                        <SendIcon aria-hidden="true" />
                    </Button>
                )}
            </div>
        </form>
    );
}
