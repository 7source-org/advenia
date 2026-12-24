"use client";

import { activeTask } from "@/features/assistant/schemas";
import { TaskCard } from "./task-card";
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogTitle,
    AlertDialogHeader,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { AssistantBlocks } from "./assistant-blocks";
import { ConfirmationCard, PendingConfirmations } from "./assistant-confirmation";
import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import {
    ArrowLeftIcon,
    CheckIcon,
    CopyIcon,
    ListTodoIcon,
    MessageSquareIcon,
    MessagesSquareIcon,
    PencilIcon,
    PinIcon,
    PinOffIcon,
    PlusIcon,
    RotateCcwIcon,
    SendIcon,
    SparklesIcon,
    SquareIcon,
    ThumbsDownIcon,
    ThumbsUpIcon,
    Trash2Icon,
    XIcon,
} from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { ChatMessage, Conversation } from "./chat-api";
import { putBack, useDraft } from "./drafts";
import type { AssistantChat } from "./use-assistant-chat";
import { useVoiceNote, VoiceNoteButton, VoiceNoteStatus } from "./voice-note-button";

/** The assistant's symbol: AI sparkles on the brand's secondary surface. */
export function AssistantSymbol({ className }: { className?: string }) {
    return (
        <span
            aria-hidden="true"
            className={cn(
                "inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground ring-1 ring-border",
                className,
            )}>
            <SparklesIcon className="size-4" />
        </span>
    );
}

type WorkspaceProps = {
    chat: AssistantChat;
    name: string;
    churchName: string;
    /** Window controls of the popup (expand, close); none on the dedicated page */
    controls?: React.ReactNode;
    /** `Esc` with no subview open: the popup closes */
    onEscape?: () => void;
    composerRef: React.RefObject<HTMLTextAreaElement | null>;
    /** The workspace's heading level: h2 in the popup, h1 on the dedicated page */
    heading?: "h1" | "h2";
    initialTab?: "chat" | "tasks";
};

/**
 * The assistant's workspace (Variant A): header with the Conversations slide-over, Chat and Tasks tabs. `Esc` closes
 * an open subview first, returning focus to its trigger.
 */
export function AssistantWorkspace({
    chat,
    name,
    churchName,
    controls,
    onEscape,
    composerRef,
    initialTab = "chat",
    heading = "h2",
}: WorkspaceProps) {
    const t = useTranslations("AssistantChat");
    const [tab, setTab] = React.useState<"chat" | "tasks">(initialTab);
    const tasks = useTranslations("AssistantTasks");
    const taskHeading = React.useRef<HTMLHeadingElement>(null);
    const view = React.useRef(false);
    React.useLayoutEffect(() => {
        if (tab === "tasks" && view.current) {
            view.current = false;
            taskHeading.current?.focus();
        }
    }, [tab]);
    const [panel, setPanel] = React.useState(false);

    const trigger = React.useRef<HTMLButtonElement | null>(null);
    const focusComposer = React.useRef(false);
    // After an async creation React can commit the new panel later than the next animation frame.
    React.useLayoutEffect(() => {
        if (!panel && tab === "chat" && focusComposer.current) {
            focusComposer.current = false;
            composerRef.current?.focus();
        }
    }, [panel, tab, composerRef]);
    const Heading = heading;
    const closePanel = () => {
        setPanel(false);
        requestAnimationFrame(() => trigger.current?.focus());
    };
    /** Back from the list to the chat of the conversation just opened, ready to write. */
    const toChat = () => {
        setPanel(false);
        setTab("chat");
        focusComposer.current = true;
    };
    const title = chat.active ? chat.active.title || t("untitled") : t("untitled");

    return (
        <div
            className="flex min-h-0 flex-1 flex-col"
            onKeyDown={(event) => {
                if (event.key !== "Escape" || event.defaultPrevented) return;
                if (panel) {
                    event.preventDefault();
                    closePanel();
                } else if (onEscape) {
                    event.preventDefault();
                    onEscape();
                }
            }}>
            <header className="flex items-center justify-between gap-2 border-b bg-card px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                    <AssistantSymbol />
                    <div className="min-w-0">
                        <Heading className="truncate text-sm font-semibold text-foreground">{name}</Heading>
                        <p className="truncate text-xs text-muted-foreground">{churchName}</p>
                    </div>
                </div>
                <div className="flex items-center gap-1">
                    <Button
                        ref={trigger}
                        type="button"
                        variant={panel ? "secondary" : "ghost"}
                        size="sm"
                        aria-expanded={panel}
                        onClick={() => (panel ? closePanel() : setPanel(true))}>
                        <MessagesSquareIcon aria-hidden="true" />
                        {t("conversations")}
                    </Button>
                    {controls}
                </div>
            </header>

            {panel ? (
                <ConversationPanel
                    chat={chat}
                    name={name}
                    onDeleted={toChat}
                    onBack={closePanel}
                    onOpen={(id) => {
                        void chat.select(id);
                        toChat();
                    }}
                    onCreate={async () => {
                        await chat.create();
                        toChat();
                    }}
                />
            ) : (
                <Tabs
                    value={tab}
                    onValueChange={(value) => setTab(value as "chat" | "tasks")}
                    className="flex min-h-0 flex-1 flex-col gap-0">
                    <div className="border-b bg-card px-3 py-2">
                        <TabsList className="w-full">
                            <TabsTrigger value="chat">
                                <MessageSquareIcon aria-hidden="true" />
                                {t("chat")}
                            </TabsTrigger>
                            <TabsTrigger value="tasks">
                                <ListTodoIcon aria-hidden="true" />
                                {t("tasks", { count: chat.attention })}
                            </TabsTrigger>
                        </TabsList>
                    </div>
                    <TabsContent value="chat" className="flex min-h-0 flex-1 flex-col">
                        <div className="flex items-center gap-2 border-b bg-muted/30 px-3.5 py-1.5 text-xs">
                            <span className="truncate font-medium text-foreground">{title}</span>
                        </div>
                        <MessageLog chat={chat} name={name} title={title} />
                        {chat.notice && (
                            <div className="flex items-center justify-between gap-2 border-t bg-muted px-3 py-1 text-sm">
                                <span className="truncate">
                                    {tasks(chat.notice.status)} · {chat.notice.title}
                                </span>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                        view.current = true;
                                        setTab("tasks");
                                        chat.clearNotice();
                                    }}>
                                    {tasks("view")}
                                </Button>
                            </div>
                        )}
                        <Composer chat={chat} name={name} composerRef={composerRef} />
                    </TabsContent>
                    <TabsContent value="tasks" className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3.5">
                        <div className="flex flex-col gap-3">
                            <PendingConfirmations chat={chat} />
                            <h3 ref={taskHeading} tabIndex={-1} className="text-sm font-semibold">
                                {t("tasksHeading")}
                            </h3>
                            {chat.tasks.length ? (
                                chat.tasks.map((task) => <TaskCard key={task.id} task={task} chat={chat} />)
                            ) : (
                                <p className="text-sm text-muted-foreground">{t("noTasks")}</p>
                            )}
                            {chat.more && (
                                <Button variant="outline" onClick={chat.loadMore}>
                                    {tasks("more")}
                                </Button>
                            )}
                        </div>
                    </TabsContent>
                </Tabs>
            )}
            <p aria-live="polite" className="sr-only">
                {chat.announcement}
                {chat.notices.map((row) => tasks(row.status) + " · " + row.title).join(". ")}
            </p>
            {/* An invalidated confirmation is announced at once: approving it would no longer do what it said. */}
            <p aria-live="assertive" className="sr-only">
                {chat.urgent}
            </p>
        </div>
    );
}

function ConversationPanel({
    chat,
    name,
    onDeleted,
    onBack,
    onOpen,
    onCreate,
}: {
    chat: AssistantChat;
    name: string;
    onDeleted: () => void;
    onBack: () => void;
    onOpen: (id: string) => void;
    onCreate: () => void;
}) {
    const t = useTranslations("AssistantChat");
    const [renaming, setRenaming] = React.useState<string | null>(null);
    const [deleting, setDeleting] = React.useState<Conversation | null>(null);
    const tasks = useTranslations("AssistantTasks");
    const choice = deleting && chat.tasks.some((task) => task.conversationId === deleting.id && activeTask(task.status));
    async function remove(keep: boolean) {
        if (deleting && (await chat.remove(deleting.id, keep))) {
            setDeleting(null);
            onDeleted();
        }
    }
    const list = chat.conversations ?? [];
    return (
        <section aria-labelledby="assistant-conversations-title" className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center justify-between border-b bg-muted/40 px-3 py-2">
                <Button type="button" variant="ghost" size="sm" onClick={onBack}>
                    <ArrowLeftIcon aria-hidden="true" />
                    {t("back")}
                </Button>
                <p id="assistant-conversations-title" className="text-xs font-semibold text-foreground">
                    {t("conversations")}
                </p>
            </div>
            <div className="flex flex-col gap-2 border-b p-3">
                <Input
                    type="search"
                    aria-label={t("search")}
                    placeholder={t("search")}
                    value={chat.query}
                    onChange={(e) => chat.setQuery(e.target.value)}
                />
                <Button type="button" size="sm" onClick={onCreate}>
                    <PlusIcon aria-hidden="true" />
                    {t("newConversation")}
                </Button>
            </div>
            <ul aria-busy={chat.conversations === null} className="flex-1 space-y-1 overflow-y-auto p-2">
                {chat.conversations !== null && list.length === 0 && (
                    <li className="p-3 text-sm text-muted-foreground">{chat.query ? t("noMatches") : t("noConversations", { name })}</li>
                )}
                {list.map((conversation) => {
                    const title = conversation.title || t("untitled");
                    return (
                        <li key={conversation.id} className={cn("rounded-lg", conversation.id === chat.active?.id && "bg-muted")}>
                            {renaming === conversation.id ? (
                                <form
                                    method="post"
                                    className="flex items-center gap-1 p-1.5"
                                    // Esc cancels the rename alone, leaving the list open (the innermost view closes first).
                                    onKeyDown={(event) => {
                                        if (event.key !== "Escape") return;
                                        event.preventDefault();
                                        setRenaming(null);
                                    }}
                                    onSubmit={(event) => {
                                        event.preventDefault();
                                        const value = String(new FormData(event.currentTarget).get("title") ?? "").trim();
                                        setRenaming(null);
                                        void chat.update(conversation, { title: value });
                                    }}>
                                    <Input
                                        name="title"
                                        aria-label={t("titleLabel")}
                                        defaultValue={conversation.title}
                                        maxLength={120}
                                        autoFocus
                                    />
                                    <Button type="submit" size="sm">
                                        {t("save")}
                                    </Button>
                                    <Button type="button" variant="ghost" size="sm" onClick={() => setRenaming(null)}>
                                        {t("cancel")}
                                    </Button>
                                </form>
                            ) : (
                                <div className="flex items-center gap-1 p-1">
                                    <button
                                        type="button"
                                        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                                        aria-current={conversation.id === chat.active?.id ? "true" : undefined}
                                        onClick={() => onOpen(conversation.id)}>
                                        {conversation.pinned && (
                                            <PinIcon className="size-3.5 shrink-0 text-muted-foreground" aria-label={t("pinned")} />
                                        )}
                                        <span className="truncate">{title}</span>
                                    </button>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={conversation.pinned ? t("unpin", { title }) : t("pin", { title })}
                                        aria-pressed={conversation.pinned}
                                        onClick={() => void chat.update(conversation, { pinned: !conversation.pinned })}>
                                        {conversation.pinned ? <PinOffIcon aria-hidden="true" /> : <PinIcon aria-hidden="true" />}
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={t("rename", { title })}
                                        onClick={() => setRenaming(conversation.id)}>
                                        <PencilIcon aria-hidden="true" />
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={t("delete", { title })}
                                        onClick={() => setDeleting(conversation)}>
                                        <Trash2Icon aria-hidden="true" />
                                    </Button>
                                </div>
                            )}
                        </li>
                    );
                })}
            </ul>
            {choice ? (
                <AlertDialog
                    open
                    onOpenChange={(open) => {
                        if (!open) setDeleting(null);
                    }}>
                    <AlertDialogContent finalFocus={false}>
                        <AlertDialogHeader>
                            <AlertDialogTitle>{t("deleteTitle")}</AlertDialogTitle>
                            <AlertDialogDescription>{tasks("choice")}</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel>{t("back")}</AlertDialogCancel>
                            <Button variant="destructive" onClick={() => void remove(false)}>
                                {tasks("cancelAll")}
                            </Button>
                            <Button onClick={() => void remove(true)}>{tasks("keep")}</Button>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            ) : (
                <ConfirmDialog
                    open={deleting !== null}
                    onOpenChange={(open) => !open && setDeleting(null)}
                    title={t("deleteTitle")}
                    description={t("deleteDescription")}
                    confirmLabel={t("deleteConfirm")}
                    destructive
                    // The chat tells its own failures
                    onConfirm={async () => ({ ok: !deleting || (await chat.remove(deleting.id)) })}
                />
            )}
        </section>
    );
}

function MessageLog({ chat, name, title }: { chat: AssistantChat; name: string; title: string }) {
    const t = useTranslations("AssistantChat");
    const end = React.useRef<HTMLDivElement | null>(null);
    const last = chat.messages.at(-1);
    // A block body: browsers now return a promise from scrollIntoView, which React would take for a cleanup.
    React.useEffect(() => {
        end.current?.scrollIntoView?.({ block: "end" });
    }, [chat.messages.length, last?.content]);
    const latestId = last?.id;
    return (
        // The log is not live: replies stream piece by piece, and the finished reply is announced once instead.
        <div role="log" aria-label={t("log", { title })} aria-live="off" className="flex flex-1 flex-col gap-3 overflow-y-auto p-3.5">
            {chat.messages.length === 0 && !chat.streaming && (
                <div className="m-auto flex max-w-xs flex-col items-center gap-2 text-center">
                    <AssistantSymbol className="size-10" />
                    <p className="text-sm text-muted-foreground">{t("empty", { name })}</p>
                </div>
            )}
            {chat.messages.map((message) => (
                <Bubble key={message.id} message={message} name={name} chat={chat} retryable={message.id === latestId && !chat.streaming} />
            ))}
            {chat.streaming && !chat.messages.some((m) => m.id === chat.streaming?.replyId && m.content) && (
                <p role="status" className="text-xs text-muted-foreground">
                    {t("writing", { name })}
                </p>
            )}
            <div ref={end} />
        </div>
    );
}

function Bubble({ message, name, chat, retryable }: { message: ChatMessage; name: string; chat: AssistantChat; retryable: boolean }) {
    const t = useTranslations("AssistantChat");
    const format = useFormatter();
    const [copied, setCopied] = React.useState(false);
    const assistant = message.role === "assistant";
    const author = assistant ? name : t("you");
    const time = format.dateTime(new Date(message.createdAt), { hour: "numeric", minute: "2-digit" });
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
                <AssistantBlocks
                    blocks={message.blocks}
                    confirmation={(block) => <ConfirmationCard id={block.id} title={block.title} chat={chat} />}
                />
            </div>
            {assistant && (message.status === "interrupted" || message.status === "stopped") && (
                <div role="status" className="flex flex-wrap items-center gap-2 pl-1 text-xs text-muted-foreground">
                    <span>{message.status === "stopped" ? t("stopped") : t("interrupted")}</span>
                    {retryable && (
                        <Button type="button" variant="outline" size="xs" onClick={() => void chat.retry(message.id)}>
                            <RotateCcwIcon aria-hidden="true" />
                            {t("retry")}
                        </Button>
                    )}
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
                    <Button
                        type="button"
                        variant={message.rating === 1 ? "secondary" : "ghost"}
                        size="icon-xs"
                        aria-label={t("helpful")}
                        aria-pressed={message.rating === 1}
                        onClick={() => void chat.rate(message, 1)}>
                        <ThumbsUpIcon aria-hidden="true" />
                    </Button>
                    <Button
                        type="button"
                        variant={message.rating === -1 ? "secondary" : "ghost"}
                        size="icon-xs"
                        aria-label={t("notHelpful")}
                        aria-pressed={message.rating === -1}
                        onClick={() => void chat.rate(message, -1)}>
                        <ThumbsDownIcon aria-hidden="true" />
                    </Button>
                </div>
            )}
        </article>
    );
}

const subjectKeys = { service: "thisService", ministry: "thisMinistry", schedule: "thisSchedule" } as const;

function Composer({
    chat,
    name,
    composerRef,
}: {
    chat: AssistantChat;
    name: string;
    composerRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
    const t = useTranslations("AssistantChat");
    const format = useFormatter();
    const { drafts, draftId } = chat;
    const { text, reviewing, unsent } = useDraft(drafts, draftId);
    const blocked = chat.blockedUntil;
    const paused = !!blocked || chat.wait !== null;
    const tasks = useTranslations("AssistantTasks");
    /** Sent during a reply: the message stays in the composer and goes when the reply ends, unless it is edited */
    const [waiting, setWaiting] = React.useState(false);
    const dispatch = (content: string, background = false) => {
        drafts.set(draftId, (draft) => ({ ...draft, text: "", reviewing: false }));
        setWaiting(false);
        void chat.send(content, background);
    };
    const submit = (background = false) => {
        const content = text.trim();
        if (!content || paused) return;
        if (chat.streaming) setWaiting(true);
        else dispatch(content, background);
    };
    const proceed = React.useEffectEvent((settled: boolean) => {
        // After a reply that did not finish the Person chooses: try it again, or send this.
        if (settled && !paused) dispatch(text.trim());
        else setWaiting(false);
    });
    const { onReplyEnd } = chat;
    React.useEffect(() => {
        if (waiting) return onReplyEnd((settled) => proceed(settled));
    }, [waiting, onReplyEnd]);
    // The recording may have begun before its conversation was created: the transcript goes to the one on screen now.
    const current = React.useRef(draftId);
    React.useLayoutEffect(() => void (current.current = draftId), [draftId]);
    const note = useVoiceNote(chat, (transcript) => {
        drafts.set(current.current, (draft) => ({
            ...draft,
            text: draft.text.trim() ? draft.text.trimEnd() + " " + transcript : transcript,
            reviewing: true,
        }));
        // A waiting message it joins changed: the Person reviews it before it goes.
        setWaiting(false);
        composerRef.current?.focus();
    });
    const subject = chat.context ? t("about", { subject: t(subjectKeys[chat.context.subject]) }) : null;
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
                    {t("blocked", { name, time: format.dateTime(new Date(blocked), { dateStyle: "medium", timeStyle: "short" }) })}
                    {chat.support && " " + t("support", { support: chat.support })}
                </p>
            )}
            {chat.wait !== null && !blocked && (
                <p role="status" className="mb-2 rounded-lg bg-secondary px-2.5 py-1.5 text-xs text-secondary-foreground">
                    {t("wait", { seconds: chat.wait })}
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
            {chat.voice && <VoiceNoteStatus note={note} />}
            {subject && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-secondary px-2.5 py-1 text-xs text-secondary-foreground">
                    <span>{subject}</span>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t("removeContext")}
                        onClick={() => chat.setContext(null)}>
                        <XIcon aria-hidden="true" />
                    </Button>
                </div>
            )}
            <div className="flex items-end gap-1.5">
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={!text.trim() || paused || !!chat.streaming}
                    title={tasks("background")}
                    aria-label={tasks("background")}
                    onClick={() => submit(true)}>
                    <ListTodoIcon aria-hidden="true" />
                </Button>
                <Textarea
                    ref={composerRef}
                    aria-label={t("composer", { name })}
                    value={text}
                    maxLength={chat.caps.maxCharacters}
                    onChange={(event) => {
                        const { value } = event.target;
                        drafts.set(draftId, (draft) => ({ ...draft, text: value }));
                        setWaiting(false);
                    }}
                    onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) {
                            event.preventDefault();
                            submit();
                        }
                    }}
                    rows={1}
                    placeholder={t("placeholder", { name })}
                    className="max-h-40 min-h-10 resize-none bg-background text-sm"
                />
                {/* It stays during a reply, so a recording under way can always be stopped. */}
                {chat.voice && <VoiceNoteButton note={note} disabled={paused} />}
                {chat.streaming ? (
                    <Button type="button" variant="destructive" size="icon" aria-label={t("stop")} onClick={() => void chat.stop()}>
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
