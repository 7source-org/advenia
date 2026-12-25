"use client";
import { useCallback, useMemo, useState } from "react";
import useSWRInfinite from "swr/infinite";
import {
    type Answer,
    configFor,
    type Key,
    read,
    type ReadOptions,
    type ReadScope,
    signedOut,
    useOwner,
    usePrivateRead,
    useResume,
} from "./use-private-read";

// Apart from use-private-read.tsx, which every signed-in screen loads: only what shows such a list brings this.

/** Without its `pagination` when it was begun here (`usePrivateCache`) and not read yet */
export type FirstPage<T> = { data: T[]; pagination?: { pageSize: number; total: number } };
type Page<T> = Required<FirstPage<T>>;

/**
 * The rows of a paged list, one page after the other: the first, then what `more` adds, or `all` of them. Everything else is
 * as in `usePrivateRead`. Each read brings again every page on screen, since a row can move from one to another: poll it
 * slowly. A row can come twice, when the list moved between two pages.
 */
export function usePrivatePages<T>(
    scope: ReadScope,
    path: (page: number) => string,
    { enabled = true, paused = false, every = 0, all = false }: ReadOptions & { all?: boolean } = {},
) {
    const owner = useOwner(scope);
    const [stopped, setStopped] = useState(false);
    const key = (index: number, previous: Answer | null): Key | null => {
        if (!enabled) return null;
        if (previous) {
            if ("denied" in previous) return null;
            const { pageSize, total } = (previous.data as Page<T>).pagination;
            if (index * pageSize >= total) return null;
        }
        return [owner, path(index + 1)];
    };
    const {
        data: answers,
        error,
        mutate,
        size,
        setSize,
    } = useSWRInfinite<Answer, Error>(key, read, {
        ...configFor(stopped || paused ? 0 : every, paused),
        initialSize: all ? Infinity : 1,
        revalidateAll: true,
    });
    const denied = answers?.some((answer) => "denied" in answer) ?? false;
    if (stopped !== denied) setStopped(denied);

    const refresh = useCallback(() => mutate().catch(signedOut), [mutate]);
    useResume(path(1), paused, refresh);
    const more = useCallback(() => void setSize((size) => size + 1), [setSize]);
    // The same rows while nothing changed, as `usePrivateRead` gives: who reads them compares them
    const pages = useMemo(
        () => (denied ? undefined : answers?.flatMap((answer) => ("data" in answer ? [answer.data as Page<T>] : []))),
        [answers, denied],
    );
    const data = useMemo(() => pages?.flatMap((page) => page.data), [pages]);
    const first = pages?.[0]?.pagination;
    return {
        data,
        total: first?.total ?? 0,
        /** A page `more` asked for has not arrived */
        adding: !!first && pages.length < Math.min(size, Math.ceil(first.total / first.pageSize)),
        denied,
        error,
        refresh,
        more,
    };
}

/**
 * What comes after a first page that someone else reads: the page's own data, or `useExtendedRead` below. Reads nothing until
 * `more`, then every page it added. `first` is what that page says of the list; `path(1)` is its own address.
 */
export function useNextPages<T>(
    scope: ReadScope,
    path: (page: number) => string,
    first: { pageSize: number; total: number } | undefined,
    { enabled = true, paused = false }: ReadOptions = {},
) {
    const start = path(1);
    /** The list that was extended: another search, or another conversation, begins with its first page */
    const [extended, setExtended] = useState<string | null>(null);
    const [retrying, setRetrying] = useState(false);
    const open = extended === start;
    const rest = usePrivatePages<T>(scope, (page) => path(page + 1), { enabled: enabled && open, paused });
    const complete = first && (rest.data ? rest.data.length + first.pageSize >= rest.total : first.total <= first.pageSize);
    // The pages on screen are read again by themselves; only the one that was asked for is told about.
    const waiting = open && (!rest.data || rest.adding);
    const failed = waiting && (rest.denied || !!rest.error) && !retrying;
    const { refresh, more: addPage } = rest;
    const more = () => {
        if (!open) setExtended(start);
        else if (failed) {
            setRetrying(true);
            void refresh().finally(() => setRetrying(false));
        } else if (!waiting) addPage();
    };
    return {
        rows: open ? rest.data : undefined,
        /** How many the whole list has, by the last read, once there are `rows` */
        total: rest.total,
        hasMore: !!first && !complete,
        adding: waiting && !failed,
        /** What `more` asked for could not be read, or was refused. A lost read is tried again by itself, or by `more`. */
        failed,
        refresh,
        more,
    };
}

/**
 * A list whose first page is also written here (`usePrivateCache`, at `path(1)`), and which `more` extends with the next
 * ones. While that page is `written`, it alone is not read: what is here is ahead of what the server has.
 */
export function useExtendedRead<T extends { id: string }>(
    scope: ReadScope,
    path: (page: number) => string,
    { enabled = true, paused = false, written = false }: ReadOptions & { written?: boolean } = {},
) {
    const first = usePrivateRead<FirstPage<T>>(scope, path(1), { enabled, paused: paused || written });
    const next = useNextPages<T>(scope, path, first.data?.pagination, { enabled, paused });
    const { refresh: refreshFirst } = first;
    const { refresh: refreshRest } = next;
    const refresh = useCallback(() => Promise.all([refreshFirst(), refreshRest()]), [refreshFirst, refreshRest]);
    return {
        /** The first page, and what `more` added after it; a row can be in both */
        first: first.data?.data,
        rest: next.rows,
        hasMore: next.hasMore,
        adding: !first.denied && next.adding,
        failed: !first.denied && next.failed,
        denied: first.denied,
        error: first.error,
        isLoading: first.isLoading,
        refresh,
        more: next.more,
    };
}
