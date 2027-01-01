"use client";
import * as React from "react";
import { useTranslations } from "next-intl";
import { ArrowLeftIcon, PencilIcon, PinIcon, PinOffIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PendingButton } from "@/components/pending-button";
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { activeTask } from "@/features/assistant/schemas";
import { focusIfLost, useFocusWhenGone } from "@/hooks/use-focus-when-gone";
import { isComposing } from "@/lib/composing";
import { cn } from "@/lib/utils";
import type { Conversation } from "./chat-api";
import type { AssistantChat } from "./use-assistant-chat";
import type { ChatConversations } from "./use-conversations";

/** The slide-over with the Person's conversations: search, open, begin, rename, pin and delete. */
export function ConversationPanel({
    chat,
    name,
    onDeleted,
    onBack,
    onOpen,
    creating,
    onCreate,
}: {
    chat: AssistantChat;
    name: string;
    /** One was deleted that had tasks: back to the chat */
    onDeleted: () => void;
    onBack: () => void;
    onOpen: (id: string) => void;
    /** A new one is on its way */
    creating: boolean;
    onCreate: () => void;
}) {
    const t = useTranslations("AssistantChat");
    /** The question about the one to delete, which has active tasks or not */
    const [asking, setAsking] = React.useState<"tasks" | "alone" | null>(null);
    const deleting = React.useRef<Conversation | null>(null);
    const [removing, setRemoving] = React.useState<"keep" | "cancel" | null>(null);
    /** The question ended with the conversation deleted: the button that opened it is gone */
    const gone = React.useRef(false);
    const heading = React.useRef<HTMLParagraphElement>(null);
    const tasks = useTranslations("AssistantTasks");
    const { list, failed, older, query, activeId, actions } = chat.conversations;
    const rows = React.useRef<HTMLUListElement>(null);
    /** The last one when more were asked for: the focus then goes to the next, if it is still on the button */
    const askedAt = React.useRef<string | null>(null);
    const asker = React.useRef<HTMLButtonElement>(null);
    const lastId = list?.at(-1)?.id;
    React.useLayoutEffect(() => {
        if (askedAt.current === null || older.adding || lastId === askedAt.current) return;
        const first = rows.current?.querySelector(`[data-conversation="${askedAt.current}"]`)?.nextElementSibling;
        const button = first?.querySelector("button");
        if (button && document.activeElement === asker.current) button.focus();
        else focusIfLost(button);
        askedAt.current = null;
    }, [older.adding, lastId]);
    // The search ends with the panel, however it closes.
    React.useEffect(() => () => actions.setQuery(""), [actions]);
    function ask(conversation: Conversation) {
        deleting.current = conversation;
        gone.current = false;
        const busy = chat.tasks.list.some((task) => task.conversationId === conversation.id && activeTask(task.status));
        setAsking(busy ? "tasks" : "alone");
    }
    async function remove(choice: "keep" | "cancel") {
        setRemoving(choice);
        gone.current = await chat.actions.remove(deleting.current!.id, choice === "keep");
        setRemoving(null);
        if (!gone.current) return;
        setAsking(null);
        onDeleted();
    }
    const afterQuestion = () => (gone.current ? (heading.current ?? false) : true);
    return (
        <section
            aria-labelledby="assistant-conversations-title"
            className="flex min-h-0 flex-1 flex-col motion-safe:animate-in motion-safe:duration-100 motion-safe:fade-in-0 motion-safe:zoom-in-95">
            <div className="flex items-center justify-between border-b bg-muted/40 px-3 py-2">
                <Button type="button" variant="ghost" size="sm" onClick={onBack}>
                    <ArrowLeftIcon aria-hidden="true" />
                    {t("back")}
                </Button>
                <p
                    ref={heading}
                    id="assistant-conversations-title"
                    tabIndex={-1}
                    className="rounded-sm text-sm font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {t("conversations")}
                </p>
            </div>
            <div className="flex flex-col gap-2 border-b p-3">
                <Input
                    type="search"
                    aria-label={t("search")}
                    placeholder={t("searchPlaceholder")}
                    value={query}
                    onChange={(e) => actions.setQuery(e.target.value)}
                />
                <PendingButton type="button" size="sm" pending={creating} onClick={onCreate}>
                    <PlusIcon aria-hidden="true" />
                    {t("newConversation")}
                </PendingButton>
            </div>
            <ul ref={rows} aria-busy={list === null && !failed} className="flex-1 space-y-1 overflow-y-auto overscroll-contain p-2">
                {list === null && failed && <li className="p-3 text-sm text-muted-foreground">{t("listFailed")}</li>}
                {list?.length === 0 && (
                    <li className="p-3 text-sm text-muted-foreground">{query ? t("noMatches") : t("noConversations", { name })}</li>
                )}
                {list?.map((conversation) => (
                    <ConversationRow
                        key={conversation.id}
                        conversation={conversation}
                        active={conversation.id === activeId}
                        onOpen={onOpen}
                        onDelete={ask}
                        update={actions.update}
                    />
                ))}
                {!!list?.length && older.hasMore && (
                    <li className="flex flex-col items-center gap-1.5 p-2">
                        {older.failed && <p className="text-sm text-muted-foreground">{t("olderFailed")}</p>}
                        <PendingButton
                            ref={asker}
                            type="button"
                            variant="outline"
                            size="sm"
                            pending={older.adding}
                            onClick={() => {
                                askedAt.current = lastId ?? null;
                                older.more();
                            }}>
                            {t("older")}
                        </PendingButton>
                    </li>
                )}
            </ul>
            <AlertDialog open={asking === "tasks"} onOpenChange={(open) => !open && !removing && setAsking(null)}>
                <AlertDialogContent finalFocus={afterQuestion}>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t("deleteTitle")}</AlertDialogTitle>
                        <AlertDialogDescription>{tasks("choice")}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={!!removing}>{t("back")}</AlertDialogCancel>
                        <PendingButton
                            variant="destructive"
                            pending={removing === "cancel"}
                            disabled={removing === "keep"}
                            onClick={() => void remove("cancel")}>
                            {tasks("cancelAll")}
                        </PendingButton>
                        <PendingButton pending={removing === "keep"} disabled={removing === "cancel"} onClick={() => void remove("keep")}>
                            {tasks("keep")}
                        </PendingButton>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
            <ConfirmDialog
                open={asking === "alone"}
                onOpenChange={(open) => !open && setAsking(null)}
                title={t("deleteTitle")}
                description={t("deleteDescription")}
                confirmLabel={t("deleteConfirm")}
                destructive
                finalFocus={afterQuestion}
                // The chat tells its own failures
                onConfirm={async () => ({ ok: (gone.current = await chat.actions.remove(deleting.current!.id)) })}
            />
        </section>
    );
}

type RowProps = {
    conversation: Conversation;
    active: boolean;
    onOpen: (id: string) => void;
    onDelete: (conversation: Conversation) => void;
    update: ChatConversations["actions"]["update"];
};

/** A conversation of the list. What is done to it leaves the focus on its own button. */
function ConversationRow({ conversation, active, onOpen, onDelete, update }: RowProps) {
    const t = useTranslations("AssistantChat");
    const [renaming, setRenaming] = React.useState(false);
    const [pinning, startPinning] = React.useTransition();
    const rename = React.useRef<HTMLButtonElement>(null);
    const pin = React.useRef<HTMLButtonElement>(null);
    const { id, pinned } = conversation;
    const title = conversation.title || t("untitled");
    /** The Person has just pinned it, or the opposite, here */
    const moved = React.useRef(false);
    // Its new place in the list may take the element out of the page for a moment, and the focus with it.
    React.useLayoutEffect(() => {
        if (moved.current) focusIfLost(pin.current);
        moved.current = false;
    }, [pinned]);
    return (
        <li data-conversation={id} className={cn("rounded-lg", active && "bg-muted")}>
            {renaming ? (
                <RenameForm conversation={conversation} update={update} onClose={() => setRenaming(false)} next={() => rename.current} />
            ) : (
                <div className="flex items-center gap-1 p-1">
                    <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-base hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        aria-current={active ? "true" : undefined}
                        onClick={() => onOpen(id)}>
                        {pinned && <PinIcon className="size-3.5 shrink-0 text-muted-foreground" aria-label={t("pinned")} />}
                        <span className="truncate">{title}</span>
                    </button>
                    {/* The name says what it does, so it is not a pressed button too */}
                    <PendingButton
                        ref={pin}
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={pinned ? t("unpin", { title }) : t("pin", { title })}
                        pending={pinning}
                        onClick={() =>
                            startPinning(async () => {
                                moved.current = true;
                                await update(conversation, { pinned: !pinned });
                            })
                        }>
                        {pinned ? <PinOffIcon aria-hidden="true" /> : <PinIcon aria-hidden="true" />}
                    </PendingButton>
                    <Button
                        ref={rename}
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("rename", { title })}
                        onClick={() => setRenaming(true)}>
                        <PencilIcon aria-hidden="true" />
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("delete", { title })}
                        onClick={() => onDelete(conversation)}>
                        <Trash2Icon aria-hidden="true" />
                    </Button>
                </div>
            )}
        </li>
    );
}

/** The new name of a conversation, in its row. It stays, with what was typed, until it is saved or cancelled. */
function RenameForm({
    conversation,
    update,
    onClose,
    next,
}: Pick<RowProps, "conversation" | "update"> & { onClose: () => void; next: () => HTMLElement | null }) {
    const t = useTranslations("AssistantChat");
    const [saving, startSaving] = React.useTransition();
    const form = React.useRef<HTMLFormElement>(null);
    useFocusWhenGone(form, next);
    return (
        <form
            ref={form}
            method="post"
            className="flex items-center gap-1 p-1.5"
            // Esc cancels the rename alone, leaving the list open (the innermost view closes first).
            onKeyDown={(event) => {
                if (event.key !== "Escape" || isComposing(event)) return;
                event.preventDefault();
                if (!saving) onClose();
            }}
            onSubmit={(event) => {
                event.preventDefault();
                const title = String(new FormData(event.currentTarget).get("title") ?? "").trim();
                if (saving) return;
                startSaving(async () => {
                    if (await update(conversation, { title })) onClose();
                });
            }}>
            <Input
                name="title"
                aria-label={t("titleLabel")}
                defaultValue={conversation.title}
                maxLength={120}
                // eslint-disable-next-line advenia/no-autofocus -- renaming a conversation mounts a single field in place of the button that was just pressed
                autoFocus
                readOnly={saving}
            />
            <PendingButton type="submit" size="sm" pending={saving}>
                {t("save")}
            </PendingButton>
            <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onClose}>
                {t("cancel")}
            </Button>
        </form>
    );
}
