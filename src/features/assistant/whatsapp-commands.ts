import { z } from "zod";
import type { Source } from "./whatsapp-routing";
import { createFormatter, createTranslator } from "next-intl";
import { messagesFor } from "@/i18n/messages";
import { env } from "@/lib/env";
import { approveConfirmation, rejectConfirmation, confirmationsById, listConfirmations, getConfirmation } from "./confirmations";
import { controlTask, getTask, listTasks } from "./tasks";
import { taskControl, type Block, type Task } from "./schemas";
import type { Destination } from "./whatsapp-delivery";
import { normalize } from "./screening";

type Approval = Awaited<ReturnType<typeof getConfirmation>>;
export async function privateCommands({ actor, setting: { locale, timeZone, access } }: Destination) {
    const format = createFormatter({ locale, timeZone });
    const messages = await messagesFor(locale);
    const t = createTranslator({ messages, locale, namespace: "AssistantWhatsApp" });
    const tasks = createTranslator({ messages, locale, namespace: "AssistantTasks" });
    const approvals = createTranslator({ messages, locale, namespace: "AssistantConfirmations" });
    const url = env.NEXT_PUBLIC_APP_URL + "/" + access.churchSlug + "/chat";
    const session = t("session") + " " + url;
    const link = access.id;
    function approval(row: Approval) {
        const hint = row.mode === "authenticated" ? session : t("approval", { id: row.id });
        return [
            row.title,
            ...row.lines,
            approvals(("status." + row.status) as `status.${Approval["status"]}`),
            row.outcome?.text,
            row.status === "pending" ? hint : null,
        ]
            .filter(Boolean)
            .join("\n");
    }
    async function references(ids: string[]) {
        const rows = await confirmationsById(actor, link, ids);
        return (id: string) => {
            const row = rows.get(id);
            return row ? approval(row) : t("unavailable");
        };
    }
    async function task(row: Task) {
        const reference = await references(row.steps.flatMap((step) => (step.confirmationId ? [step.confirmationId] : [])));
        const steps = row.steps.map((step) =>
            [step.label, tasks(step.effect), step.confirmationId && reference(step.confirmationId)].filter(Boolean).join(" · "),
        );
        return [
            row.title,
            tasks(row.status),
            row.id,
            ...steps,
            row.correction && tasks("plan", { count: row.count, request: row.correction }),
            row.answer,
            t("help"),
        ]
            .filter(Boolean)
            .join("\n");
    }
    async function blocks(items: Block[]) {
        const reference = await references(items.flatMap((b) => (b.type === "confirmation" ? [b.id] : [])));
        return items.map((b) => {
            switch (b.type) {
                case "confirmation":
                    return reference(b.id);
                case "table":
                    return [b.title, b.columns.join(" · "), ...b.rows.map((row) => row.join(" · "))].join("\n");
                case "chart":
                    return [b.title, ...b.bars.map((bar) => bar.label + " · " + format.number(bar.value))].join("\n");
                case "download":
                    return b.title + "\n" + url;
                case "calendar":
                    return [
                        b.title,
                        ...b.events.map((e) =>
                            [
                                format.dateTime(new Date(e.date + "T12:00:00Z"), {
                                    dateStyle: "medium",
                                    timeZone: "UTC",
                                }),
                                e.time,
                                e.label,
                                e.detail,
                            ]
                                .filter(Boolean)
                                .join(" · "),
                        ),
                    ].join("\n");
                case "list":
                    return [b.title, ...b.items.map((e) => [e.label, e.detail].filter(Boolean).join(" · "))].join("\n");
                case "sources":
                    return [b.title, b.notice, ...b.items.map((e) => [e.label, e.detail, e.url].filter(Boolean).join(" · "))]
                        .filter(Boolean)
                        .join("\n");
            }
        });
    }
    async function render({ kind, id }: Source) {
        const page = { page: 1, pageSize: 10 };
        if (kind === "approval") return approval(await getConfirmation(actor, link, id));
        if (kind === "task") return task(await getTask(actor, link, id));
        if (kind === "tasks") {
            const rows = await listTasks(actor, link, page);
            return [...rows.data.map((r) => [r.title, tasks(r.status), r.id].join(" · ")), t("help")].join("\n");
        }
        const rows = await listConfirmations(actor, link, {
            ...page,
            status: "open",
        });
        return [...rows.data.map(approval), t("help")].join("\n\n");
    }
    async function command(text: string): Promise<string | Source | undefined> {
        const normalized = normalize(text);
        if (/^(help|ajuda|ayuda)$/.test(normalized)) return t("help");
        if (/^(tasks|tarefas|tareas)$/.test(normalized)) return { kind: "tasks", id: "1" };
        if (/^(approvals|aprovacoes|aprobaciones)$/.test(normalized)) return { kind: "approvals", id: "1" };
        if (
            /^(remove (a |the )?(person|member|me)|removal|remover (pessoa|membro)|remocao|eliminar (persona|miembro)|baja)\b/.test(
                normalized,
            )
        )
            return session;
        const match = /^(\S+)(?:\s+(\S+))?(?:\s+([\s\S]+))?$/.exec(text);
        if (!match) return;
        const action = normalize(match[1]!);
        const controls = {
            pause: "pause",
            pausar: "pause",
            resume: "resume",
            retomar: "resume",
            reanudar: "resume",
            cancel: "cancel",
            cancelar: "cancel",
            undo: "undo",
            desfazer: "undo",
            deshacer: "undo",
        } as const;
        const correct = /^(correct|corrigir|corregir)$/.test(action);
        const approve = /^(approve|aprovar|aprobar)$/.test(action);
        const reject = /^(reject|rejeitar|rechazar)$/.test(action);
        const detail = /^(task|tarefa|tarea)$/.test(action);
        if (!correct && !approve && !reject && !detail && !Object.hasOwn(controls, action)) return;
        const id = z.uuid().safeParse(match[2]).data;
        if (!id || (!correct && match[3])) return t("help");
        if (approve || reject) {
            if (approve) await approveConfirmation(actor, link, id, {}, { channel: "conversation" });
            else await rejectConfirmation(actor, link, id);
            return { kind: "approval", id };
        }
        if (!detail) {
            const input = taskControl.safeParse(
                correct ? { action: "correct", content: match[3] } : { action: controls[action as keyof typeof controls] },
            );
            if (!input.success) return t("help");
            await controlTask(actor, link, id, input.data);
        }
        return { kind: "task", id };
    }
    return { render, command, blocks, url };
}
