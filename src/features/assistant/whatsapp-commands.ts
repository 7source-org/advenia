import { createTranslator } from "next-intl";
import { messagesFor } from "@/i18n/messages";
import { env } from "@/lib/env";
import { approveConfirmation, rejectConfirmation, listConfirmations, getConfirmation } from "./confirmations";
import { controlTask, getTask, listTasks } from "./tasks";
import type { Block, Task } from "./schemas";
import type { Destination } from "./whatsapp-delivery";
import { normalize } from "./screening";

type Approval = Awaited<ReturnType<typeof getConfirmation>>;
export async function privateCommands({ actor, setting: { locale, access } }: Destination) {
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
    async function task(row: Task) {
        const steps = await Promise.all(
            row.steps.map(async (step) =>
                [step.label, tasks(step.effect), step.confirmationId && approval(await getConfirmation(actor, link, step.confirmationId))]
                    .filter(Boolean)
                    .join(" · "),
            ),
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
    async function block(b: Block) {
        switch (b.type) {
            case "confirmation":
                return approval(await getConfirmation(actor, link, b.id));
            case "table":
                return [b.title, b.columns.join(" · "), ...b.rows.map((row) => row.join(" · "))].join("\n");
            case "chart":
                return [b.title, ...b.bars.map((bar) => bar.label + " · " + bar.value)].join("\n");
            case "download":
                return b.title + "\n" + url;
            case "calendar":
                return [b.title, ...b.events.map((e) => [e.date, e.time, e.label, e.detail].filter(Boolean).join(" · "))].join("\n");
            case "list":
                return [b.title, ...b.items.map((e) => [e.label, e.detail].filter(Boolean).join(" · "))].join("\n");
        }
    }
    async function command(text: string) {
        const page = { page: 1, pageSize: 10 };
        const normalized = normalize(text);
        if (/^(help|ajuda|ayuda)$/.test(normalized)) return t("help");
        if (/^(tasks|tarefas|tareas)$/.test(normalized)) {
            const rows = await listTasks(actor, link, page);
            return [...rows.data.map((r) => [r.title, tasks(r.status), r.id].join(" · ")), t("help")].join("\n");
        }
        if (/^(approvals|aprovacoes|aprobaciones)$/.test(normalized)) {
            const rows = await listConfirmations(actor, link, { ...page, status: "open" });
            return [...rows.data.map(approval), t("help")].join("\n\n");
        }
        if (
            /^(remove (a |the )?(person|member|me)|removal|remover (pessoa|membro)|remocao|eliminar (persona|miembro)|baja)\b/.test(
                normalized,
            )
        )
            return session;
        const match = /^(\S+) ([\da-f-]{36})(?:\s+([\s\S]+))?$/i.exec(text);
        if (!match) return;
        const action = normalize(match[1]!);
        const id = match[2]!;
        if (/^(correct|corrigir|corregir)$/.test(action) && match[3])
            return controlTask(actor, link, id, { action: "correct", content: match[3] });
        if (match[3]) return;
        if (/^(approve|aprovar|aprobar)$/.test(action))
            return approval(await approveConfirmation(actor, link, id, {}, { channel: "conversation" }));
        if (/^(reject|rejeitar|rechazar)$/.test(action)) return approval(await rejectConfirmation(actor, link, id));
        if (/^(task|tarefa|tarea)$/.test(action)) return getTask(actor, link, id);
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
        if (Object.hasOwn(controls, action)) return controlTask(actor, link, id, { action: controls[action as keyof typeof controls] });
    }
    return { task, command, block, url };
}
