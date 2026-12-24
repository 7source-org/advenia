"use client";
import { memo, useState } from "react";
import { useTranslations } from "next-intl";
import { activeTask, type TaskControl, type Task } from "@/features/assistant/schemas";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useDraft } from "./drafts";
import type { ChatTasks } from "./use-tasks";

type Props = { task: Task; maxCharacters: number } & Pick<ChatTasks, "corrections" | "actions">;

/**
 * A task and what can be done with it. Memoized: while one runs the list changes every 2 s, with 50 cards for each page the
 * Person opened (with three pages open: 7 ms each time instead of 84, in jsdom).
 */
export const TaskCard = memo(function TaskCard({ task, corrections, actions, maxCharacters }: Props) {
    const t = useTranslations("AssistantTasks");
    const content = useDraft(corrections, task.id);
    const [undo, setUndo] = useState(false);
    const [cancel, setCancel] = useState(false);
    const [pending, setPending] = useState(false);
    async function submit(input: TaskControl) {
        if (pending) return { ok: false };
        setPending(true);
        try {
            // The chat tells its own failures
            const ok = await actions.control(task.id, input);
            // Unless the Person left and came back to write another one meanwhile
            if (ok && input.action === "correct" && corrections.get(task.id) === input.content) corrections.clear(task.id);
            return { ok };
        } finally {
            setPending(false);
        }
    }
    const active = activeTask(task.status);
    return (
        <article className="space-y-2 rounded-xl border bg-card p-3 text-sm wrap-anywhere">
            {!task.conversationId && <p className="font-medium">{t("deleted")}</p>}
            <span className="inline-block rounded-md bg-muted px-2 py-1 text-xs">{task.title || t("forbidden")}</span>
            {task.request !== task.title && <p>{task.request}</p>}
            <p className="font-semibold">{t(task.status)}</p>
            <p className="text-xs text-muted-foreground">{t("progress", { count: task.count, limit: task.allowance })}</p>
            <progress
                className="h-1.5 w-full accent-primary"
                max={task.allowance}
                value={task.count}
                aria-label={task.title || t(task.status)}
            />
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
                            <Button size="sm" disabled={pending} onClick={() => void submit({ action: "pause" })}>
                                {t("pause")}
                            </Button>
                        ) : (
                            <Button size="sm" disabled={pending || task.busy} onClick={() => void submit({ action: "resume" })}>
                                {t(task.status === "limit" ? "continue" : "resume")}
                            </Button>
                        )}
                        <Button size="sm" variant="outline" disabled={pending} onClick={() => setCancel(true)}>
                            {t("cancel")}
                        </Button>
                    </div>
                    <form
                        method="post"
                        className="space-y-2"
                        onSubmit={(event) => {
                            event.preventDefault();
                            void submit({ action: "correct", content });
                        }}>
                        <Textarea
                            disabled={pending}
                            aria-label={t("revision")}
                            placeholder={t("revision")}
                            maxLength={maxCharacters}
                            value={content}
                            onChange={(event) => corrections.set(task.id, () => event.target.value)}
                        />
                        <Button type="submit" size="sm" variant="outline" disabled={pending || !content.trim()}>
                            {t("correct")}
                        </Button>
                    </form>
                </>
            )}
            {(!active || task.status === "review") &&
                task.status !== "forbidden" &&
                task.steps.some((step) => step.effect === "reversible") && (
                    <Button variant="outline" size="sm" disabled={pending || task.busy} onClick={() => setUndo(true)}>
                        {t("undo")}
                    </Button>
                )}
            <ConfirmDialog
                open={cancel}
                onOpenChange={setCancel}
                title={t("cancel")}
                description={t("confirmCancel")}
                confirmLabel={t("cancel")}
                destructive
                onConfirm={() => submit({ action: "cancel" })}
            />
            <ConfirmDialog
                open={undo}
                onOpenChange={setUndo}
                title={t("undo")}
                confirmLabel={t("undo")}
                destructive
                onConfirm={() => submit({ action: "undo" })}
            />
        </article>
    );
});
