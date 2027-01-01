"use client";
import type { RefObject } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { PendingConfirmations } from "./assistant-confirmation";
import { TaskCard } from "./task-card";
import type { AssistantChat } from "./use-assistant-chat";

/** The Tasks tab: what awaits the Person first, then the tasks. */
export function TasksPanel({ chat, headingRef }: { chat: AssistantChat; headingRef: RefObject<HTMLHeadingElement | null> }) {
    const t = useTranslations("AssistantChat");
    const tasks = useTranslations("AssistantTasks");
    const { list, more, corrections, actions } = chat.tasks;
    return (
        <div className="flex flex-col gap-3">
            <PendingConfirmations headingRef={headingRef} />
            <h3 ref={headingRef} tabIndex={-1} className="text-base font-semibold">
                {t("tasksHeading")}
            </h3>
            {list.length ? (
                list.map((task) => (
                    <TaskCard
                        key={task.id}
                        task={task}
                        corrections={corrections}
                        actions={actions}
                        maxCharacters={chat.access.caps.maxCharacters}
                    />
                ))
            ) : (
                <p className="text-sm text-muted-foreground">{t("noTasks")}</p>
            )}
            {more && (
                <Button variant="outline" onClick={actions.more}>
                    {tasks("more")}
                </Button>
            )}
        </div>
    );
}
