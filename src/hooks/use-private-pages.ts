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
 * A list whose first page is also written here (`usePrivateCache`, at `path(1)`), and which `more` extends with the next
 * ones. While that page is `written`, it alone is not read: what is here is ahead of what the server has.
 */
export function useExtendedRead<T extends { id: string }>(
    scope: ReadScope,
    path: (page: number) => string,
    { enabled = true, paused = false, written = false }: ReadOptions & { written?: boolean } = {},
) {
    const start = path(1);
    const first = usePrivateRead<FirstPage<T>>(scope, start, { enabled, paused: paused || written });
    /** The list that was extended: another search, or another conversation, begins with its first page */
    const [extended, setExtended] = useState<string | null>(null);
    const open = extended === start;
    const rest = usePrivatePages<T>(scope, (page) => path(page + 1), { enabled: enabled && open, paused });
    const page = first.data?.pagination;
    const { data, pagination } = first.data ?? {};
    const complete = rest.data ? pagination && rest.data.length + pagination.pageSize >= rest.total : page && page.total <= page.pageSize;
    // The pages on screen are read again by themselves; only the one that was asked for is told about.
    const waiting = open && !first.denied && (!rest.data || rest.adding);
    const failed = waiting && !!rest.error;
    const { refresh: refreshFirst } = first;
    const { refresh: refreshRest, more: addPage } = rest;
    const refresh = useCallback(() => Promise.all([refreshFirst(), refreshRest()]), [refreshFirst, refreshRest]);
    const more = () => {
        if (!open) setExtended(start);
        else if (failed) void refreshRest();
        else if (!waiting) addPage();
    };
    return {
        /** The first page, and what `more` added after it; a row can be in both */
        first: data,
        rest: open ? rest.data : undefined,
        hasMore: !!page && !complete,
        adding: waiting && !failed,
        /** What `more` asked for could not be read. It is tried again by itself, or by `more`. */
        failed,
        denied: first.denied,
        error: first.error,
        isLoading: first.isLoading,
        refresh,
        more,
    };
}
