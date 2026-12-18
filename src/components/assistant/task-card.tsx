"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { activeTask, type Task } from "@/features/assistant/schemas";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/confirm-dialog";
import type { AssistantChat } from "./use-assistant-chat";

export function TaskCard({ task, chat }: { task: Task; chat: AssistantChat }) {
    const t = useTranslations("AssistantTasks");
    const [content, setContent] = useState("");
    const [undo, setUndo] = useState(false);
    const active = activeTask(task.status);
    return (
        <article className="space-y-2 rounded-xl border bg-card p-3 text-sm wrap-anywhere">
            {!task.conversationId && <p className="font-medium">{t("deleted")}</p>}
            <span className="inline-block rounded-md bg-muted px-2 py-1 text-xs">{task.title}</span>
            {task.request !== task.title && <p>{task.request}</p>}
            <p className="font-semibold">{t(task.status)}</p>
            <p className="text-xs text-muted-foreground">{t("progress", { count: task.count, limit: task.allowance })}</p>
            <progress className="h-1.5 w-full accent-primary" max={task.allowance} value={task.count} aria-label={task.title} />
            {task.busy && task.status !== "running" && <p>{t("busy")}</p>}
            {task.correction && <p>{t("plan", { request: task.correction, count: task.count })}</p>}
            {task.answer && <p className="whitespace-pre-wrap">{task.answer}</p>}
            {task.steps.length > 0 && (
                <details open={task.status === "review" || task.status === "cancelled"}>
                    <summary className="cursor-pointer py-1">{t("progress", { count: task.count, limit: task.allowance })}</summary>
                    <ol className="list-decimal space-y-1 pl-5">
                        {task.steps.map((step, index) => (
                            <li key={index}>
                                {step.label} · {t(step.effect)} {step.conflicts > 0 && step.effect === "reversible" && t("conflict")}
                            </li>
                        ))}
                    </ol>
                </details>
            )}
            {active && (
                <>
                    <div className="flex flex-wrap gap-2">
                        {task.status === "running" ? (
                            <Button size="sm" onClick={() => void chat.control(task.id, { action: "pause" })}>
                                {t("pause")}
                            </Button>
                        ) : (
                            <Button size="sm" disabled={task.busy} onClick={() => void chat.control(task.id, { action: "resume" })}>
                                {t(task.status === "limit" ? "continue" : "resume")}
                            </Button>
                        )}
                        <Button size="sm" variant="outline" onClick={() => void chat.control(task.id, { action: "cancel" })}>
                            {t("cancel")}
                        </Button>
                    </div>
                    <form
                        method="post"
                        className="space-y-2"
                        onSubmit={(event) => {
                            event.preventDefault();
                            void chat.control(task.id, { action: "correct", content });
                            setContent("");
                        }}>
                        <Textarea
                            aria-label={t("revision")}
                            placeholder={t("revision")}
                            maxLength={chat.caps.maxCharacters}
                            value={content}
                            onChange={(event) => setContent(event.target.value)}
                        />
                        <Button type="submit" size="sm" variant="outline" disabled={!content.trim()}>
                            {t("correct")}
                        </Button>
                    </form>
                </>
            )}
            {(!active || task.status === "review") &&
                task.status !== "forbidden" &&
                task.steps.some((step) => step.effect === "reversible") && (
                    <Button variant="outline" size="sm" disabled={task.busy} onClick={() => setUndo(true)}>
                        {t("undo")}
                    </Button>
                )}
            <ConfirmDialog
                open={undo}
                onOpenChange={setUndo}
                title={t("undo")}
                confirmLabel={t("undo")}
                destructive
                onConfirm={() => chat.control(task.id, { action: "undo" })}
            />
        </article>
    );
}
