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
    useResume,
} from "./use-private-read";

// Apart from use-private-read.tsx, which every signed-in screen loads: only what shows such a list brings this.

type Page<T> = { data: T[]; pagination: { pageSize: number; total: number } };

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
    return { data, total: pages?.[0]?.pagination.total ?? 0, denied, error, refresh, more };
}
