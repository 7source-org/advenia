import { z } from "zod";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { usePrivatePages } from "@/hooks/use-private-pages";
import { usePrivateRead } from "@/hooks/use-private-read";
import { useStableActions } from "@/hooks/use-stable-actions";
import { activeTask, type Task, type TaskControl } from "@/features/assistant/schemas";
import { type ChatApi, chatPaths } from "./chat-api";
import { createDrafts } from "./drafts";
import type { ChatAccess } from "./use-access";
import type { ChatAnnouncements } from "./use-announcements";
import type { ChatConfirmations } from "./use-confirmations";

/** How often the lists are read again, and how often what can still change is while a task runs */
const slow = 15_000;
const fast = 2_000;

const moving = (task: Task) => task.status === "running" || task.busy;
const requestedTask = () =>
    typeof window === "undefined" ? undefined : z.uuid().safeParse(new URLSearchParams(window.location.search).get("assistantTask")).data;

type Source = { pages: Task[]; active?: Task[]; target?: Task };

/** The rows of every read, each task as it was last changed: one read can be older than another, or than what is known. */
function join(known: Task[], { pages, active = [], target }: Source) {
    const latest = new Map(known.map((task) => [task.id, task]));
    const rows = [...(target ? [target] : []), ...pages, ...active];
    for (const row of rows) {
        const was = latest.get(row.id);
        // One that says the same stays the same object, so its card does not render.
        if (!was || (row.updatedAt >= was.updatedAt && JSON.stringify(row) !== JSON.stringify(was))) latest.set(row.id, row);
    }
    const listed = new Set(pages.map(({ id }) => id));
    const ids = [...(target ? [target.id] : []), ...active.filter(({ id }) => !listed.has(id)).map(({ id }) => id), ...listed];
    return [...new Set(ids)].map((id) => latest.get(id)!);
}

/** The tasks that ended or stopped by themselves since the last look. One that was not known counts when it is recent. */
function changes(before: Task[], after: Task[], { pages }: Source) {
    const newest = before.reduce((last, { updatedAt }) => (updatedAt > last ? updatedAt : last), "");
    return after.filter((row) => {
        if (row.status === "running" || row.status === "cancelled") return false;
        const was = before.find(({ id }) => id === row.id);
        if (was) return was.status !== row.status;
        return row.updatedAt >= newest && pages.slice(0, 50).some(({ id }) => id === row.id);
    });
}

type Props = {
    linkId: string;
    api: ChatApi;
    access: ChatAccess;
    confirmations: ChatConfirmations;
    announcements: ChatAnnouncements;
    open: boolean;
};

/**
 * The tasks of the Link. While one runs, a single short read follows the active ones (at most 50); the pages the Person
 * opened are read again slowly, and when a task leaves that read.
 */
export function useTasks({ linkId, api, access, confirmations, announcements, open }: Props) {
    const t = useTranslations("AssistantTasks");
    const scope = { linkId };
    const paths = chatPaths(linkId);
    /** The correction being written for each task */
    const [corrections] = useState(() => createDrafts(""));
    const [notices, setNotices] = useState<Task[]>([]);
    const [{ source, rows }, setBuilt] = useState<{ source: Source | null; rows: Task[] }>({ source: null, rows: [] });

    const pages = usePrivatePages<Task>(scope, (page) => paths.tasks(page), { every: slow, paused: !open });
    const more = !!pages.data && pages.total > pages.data.length;
    const running = rows.some(moving);
    const active = usePrivateRead<{ data: Task[] }>(scope, paths.tasks(1, true), {
        enabled: running || more,
        every: running ? fast : slow,
        paused: !open,
    });
    // The task a link asks for goes first, however old it is.
    const requested = requestedTask();
    const alone = usePrivateRead<Task>(scope, paths.task(requested ?? ""), {
        enabled: !!requested && !!pages.data && !pages.data.some(({ id }) => id === requested),
        every: slow,
        paused: !open,
    });
    const target = alone.data ?? pages.data?.find(({ id }) => id === requested);
    const activeRows = active.data?.data;
    const read = useMemo(() => (pages.data ? { pages: pages.data, active: activeRows, target } : null), [pages.data, activeRows, target]);
    // Joined while rendering, not in an effect: what a read changed shows in the same frame.
    if (read !== source) {
        const next = read ? join(rows, read) : [];
        setBuilt({ source: read, rows: next });
        const updates = source && read ? changes(rows, next, read) : [];
        if (updates.length) setNotices((old) => [...new Map([...old, ...updates].map((row) => [row.id, row])).values()]);
    }

    // Each change is told once, and not again with the next one.
    const told = useRef(notices);
    const { say } = announcements.actions;
    useEffect(() => {
        for (const row of notices) if (!told.current.includes(row)) say(t(row.status) + " · " + row.title);
        told.current = notices;
    }, [notices, say, t]);

    const refresh = () => Promise.all([pages.refresh(), active.refresh()]);
    const { refresh: refreshPages } = pages;
    const { refresh: refreshConfirmations } = confirmations.actions;
    // A task that ended or waits for an approval changed the pages, and may have left something to approve.
    const outdated = !!activeRows && !!pages.data?.some((row) => activeTask(row.status) && isOutdated(row, activeRows));
    useEffect(() => {
        if (!outdated) return;
        void refreshPages();
        void refreshConfirmations();
    }, [outdated, refreshPages, refreshConfirmations]);

    const actions = useStableActions({
        refresh,
        more: () => pages.more(),
        async control(id: string, input: TaskControl) {
            try {
                const task = await api.control(id, input);
                // Known at once, so what the Person did is not told to them as news
                setBuilt((built) => ({ ...built, rows: built.rows.map((row) => (row.id === id ? task : row)) }));
                setNotices((old) => old.filter((row) => row.id !== id));
                await refresh();
                return true;
            } catch (error) {
                access.actions.fail(error);
                await refresh();
                return false;
            }
        },
        clearNotices: () => setNotices([]),
    });
    return { list: rows, more, notices, corrections, actions };
}
export type ChatTasks = ReturnType<typeof useTasks>;

/** Whether a page still shows a task as it was before the active ones were read. */
function isOutdated(row: Task, active: Task[]) {
    const now = active.find(({ id }) => id === row.id);
    return !now || (now.status !== row.status && now.updatedAt > row.updatedAt);
}
