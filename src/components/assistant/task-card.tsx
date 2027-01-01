"use client";
import { memo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { activeTask, type TaskControl, type Task } from "@/features/assistant/schemas";
import { PendingButton } from "@/components/pending-button";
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
    const [acting, setActing] = useState<TaskControl["action"] | null>(null);
    const pending = acting !== null;
    /** Says what became of the task: it takes the focus when the button that was used goes away */
    const status = useRef<HTMLParagraphElement>(null);
    const cancelButton = useRef<HTMLButtonElement>(null);
    const undoButton = useRef<HTMLButtonElement>(null);
    async function submit(input: TaskControl) {
        if (pending) return { ok: false };
        setActing(input.action);
        try {
            // The chat tells its own failures
            const ok = await actions.control(task.id, input);
            // Unless the Person left and came back to write another one meanwhile
            if (ok && input.action === "correct" && corrections.get(task.id) === input.content) corrections.clear(task.id);
            return { ok };
        } finally {
            setActing(null);
        }
    }
    const active = activeTask(task.status);
    const running = task.status === "running";
    const moving = acting === "pause" || acting === "resume";
    return (
        <article className="space-y-2 rounded-xl border bg-card p-3 text-base wrap-anywhere">
            {!task.conversationId && <p className="font-medium">{t("deleted")}</p>}
            <span className="inline-block rounded-md bg-muted px-2 py-1 text-sm">{task.title || t("forbidden")}</span>
            {task.request !== task.title && <p>{task.request}</p>}
            <p ref={status} tabIndex={-1} className="rounded-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {t(task.status)}
            </p>
            <p className="text-sm text-muted-foreground">{t("progress", { count: task.count, limit: task.allowance })}</p>
            <progress
                className="h-1.5 w-full accent-primary"
                max={task.allowance}
                value={task.count}
                aria-label={task.title || t(task.status)}
            />
            {task.busy && !running && <p>{t("busy")}</p>}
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
                        {/* One button, so the focus stays on it from Pause to Resume, the end of the current step included */}
                        <PendingButton
                            size="sm"
                            pending={moving || (task.busy && !running)}
                            disabled={pending && !moving}
                            onClick={() => void submit({ action: running ? "pause" : "resume" })}>
                            {t(running ? "pause" : task.status === "limit" ? "continue" : "resume")}
                        </PendingButton>
                        <Button ref={cancelButton} size="sm" variant="outline" disabled={pending} onClick={() => setCancel(true)}>
                            {t("cancel")}
                        </Button>
                    </div>
                    <form
                        method="post"
                        className="space-y-2"
                        onSubmit={async (event) => {
                            event.preventDefault();
                            const form = event.currentTarget;
                            const { ok } = await submit({ action: "correct", content });
                            if (ok && form.contains(document.activeElement)) status.current?.focus();
                        }}>
                        <Textarea
                            readOnly={pending}
                            aria-label={t("revision")}
                            placeholder={t("revisionExample")}
                            maxLength={maxCharacters}
                            value={content}
                            onChange={(event) => corrections.set(task.id, () => event.target.value)}
                        />
                        <PendingButton
                            type="submit"
                            size="sm"
                            variant="outline"
                            pending={acting === "correct"}
                            disabled={pending || !content.trim()}>
                            {t("correct")}
                        </PendingButton>
                    </form>
                </>
            )}
            {(!active || task.status === "review") &&
                task.status !== "forbidden" &&
                task.steps.some((step) => step.effect === "reversible") && (
                    <Button ref={undoButton} variant="outline" size="sm" disabled={pending || task.busy} onClick={() => setUndo(true)}>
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
                finalFocus={() => cancelButton.current ?? status.current}
                onConfirm={() => submit({ action: "cancel" })}
            />
            <ConfirmDialog
                open={undo}
                onOpenChange={setUndo}
                title={t("undo")}
                confirmLabel={t("undo")}
                destructive
                finalFocus={() => undoButton.current ?? status.current}
                onConfirm={() => submit({ action: "undo" })}
            />
        </article>
    );
});
