"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { ListTodoIcon, MessageSquareIcon, MessagesSquareIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isComposing } from "@/lib/composing";
import { ChatConfirmationsContext } from "./assistant-confirmation";
import { AssistantSymbol } from "./assistant-symbol";
import { Composer } from "./composer";
import { ConversationPanel } from "./conversation-panel";
import { MessageLog } from "./message-log";
import { TasksPanel } from "./tasks-panel";
import type { AssistantChat } from "./use-assistant-chat";

export type WorkspaceTab = "chat" | "tasks";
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
    /** The open tab and the way to another, when the page has them in its address; the popup keeps its own */
    tabs?: readonly [open: WorkspaceTab | undefined, change: (tab: WorkspaceTab) => void];
};

/**
 * The assistant's workspace (Variant A): header with the Conversations slide-over, Chat and Tasks tabs. `Esc` closes
 * an open subview first, returning focus to its trigger.
 */
export function AssistantWorkspace({ chat, name, churchName, controls, onEscape, composerRef, tabs, heading = "h2" }: WorkspaceProps) {
    const t = useTranslations("AssistantChat");
    const own = React.useState<WorkspaceTab>("chat");
    const [tab = "chat", changeTab] = tabs ?? own;
    const setTab = (next: WorkspaceTab) => {
        if (next !== tab) changeTab(next);
    };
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
    const [creating, startCreating] = React.useTransition();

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
    const { conversations, confirmations, reply } = chat;
    const { notices, actions: taskActions } = chat.tasks;
    const notice = notices[0];
    const title = conversations.active?.title || t("untitled");

    return (
        <ChatConfirmationsContext value={confirmations}>
            <div
                className="flex min-h-0 flex-1 flex-col"
                onKeyDown={(event) => {
                    if (event.key !== "Escape" || event.defaultPrevented || isComposing(event)) return;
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
                            conversations.actions.choose(id);
                            toChat();
                        }}
                        creating={creating}
                        onCreate={() =>
                            startCreating(async () => {
                                const id = await conversations.actions.create();
                                // Not after a failure, nor when the Person opened another one meanwhile
                                if (id && id === conversations.actions.current().id) toChat();
                            })
                        }
                    />
                ) : (
                    <Tabs
                        value={tab}
                        onValueChange={(value) => setTab(value as WorkspaceTab)}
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
                            <MessageLog key={reply.draftId} chat={chat} name={name} title={title} composerRef={composerRef} />
                            {notice && (
                                <div className="flex items-center justify-between gap-2 border-t bg-muted px-3 py-1 text-sm">
                                    <span className="truncate">
                                        {tasks(notice.status)} · {notice.title}
                                    </span>
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => {
                                            view.current = true;
                                            setTab("tasks");
                                            taskActions.clearNotices();
                                        }}>
                                        {tasks("view")}
                                    </Button>
                                </div>
                            )}
                            <Composer
                                access={chat.access}
                                say={chat.announcements.actions.say}
                                reply={reply}
                                name={name}
                                composerRef={composerRef}
                            />
                        </TabsContent>
                        <TabsContent value="tasks" className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain p-3.5">
                            <TasksPanel chat={chat} headingRef={taskHeading} />
                        </TabsContent>
                    </Tabs>
                )}
            </div>
        </ChatConfirmationsContext>
    );
}
