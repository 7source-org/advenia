"use client";
import * as React from "react";
import { useTranslations } from "next-intl";
import { ArrowLeftIcon, PencilIcon, PinIcon, PinOffIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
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
import { cn } from "@/lib/utils";
import type { Conversation } from "./chat-api";
import type { AssistantChat } from "./use-assistant-chat";

/** The slide-over with the Person's conversations: search, open, begin, rename, pin and delete. */
export function ConversationPanel({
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
    const { list, failed, query, activeId, actions } = chat.conversations;
    // The search ends with the panel, however it closes.
    React.useEffect(() => () => actions.setQuery(""), [actions]);
    const choice = deleting && chat.tasks.list.some((task) => task.conversationId === deleting.id && activeTask(task.status));
    async function remove(keep: boolean) {
        if (deleting && (await chat.actions.remove(deleting.id, keep))) {
            setDeleting(null);
            onDeleted();
        }
    }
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
                    value={query}
                    onChange={(e) => actions.setQuery(e.target.value)}
                />
                <Button type="button" size="sm" onClick={onCreate}>
                    <PlusIcon aria-hidden="true" />
                    {t("newConversation")}
                </Button>
            </div>
            <ul aria-busy={list === null && !failed} className="flex-1 space-y-1 overflow-y-auto p-2">
                {list === null && failed && <li className="p-3 text-sm text-muted-foreground">{t("listFailed")}</li>}
                {list?.length === 0 && (
                    <li className="p-3 text-sm text-muted-foreground">{query ? t("noMatches") : t("noConversations", { name })}</li>
                )}
                {list?.map((conversation) => {
                    const title = conversation.title || t("untitled");
                    return (
                        <li key={conversation.id} className={cn("rounded-lg", conversation.id === activeId && "bg-muted")}>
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
                                        void actions.update(conversation, { title: value });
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
                                        aria-current={conversation.id === activeId ? "true" : undefined}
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
                                        onClick={() => void actions.update(conversation, { pinned: !conversation.pinned })}>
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
                    onConfirm={async () => ({ ok: !deleting || (await chat.actions.remove(deleting.id)) })}
                />
            )}
        </section>
    );
}
