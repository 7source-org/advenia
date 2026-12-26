"use client";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import useSWR, { SWRConfig, type SWRConfiguration, unstable_serialize, useSWRConfig } from "swr";
import { readFailure } from "@/lib/api/browser";

// The only module that imports SWR, with use-private-pages.ts (lint): what it reads is private to a person and to a Church, and SWR's own defaults
// would show it to the next one. See .claude/rules/ui.md.

/** Whose data an address answers with. By id: a slug can pass to another Church. `"instance"`: no Church's, for its administrators. */
export type ReadScope = "instance" | { churchId: string } | { linkId: string };

/** An answer of the API other than 2xx, with its code for `Errors.codes`. */
export class ReadError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
    ) {
        super(code);
    }
}

/** What the cache keeps: a refusal takes the place of the data, so nothing brings the old data back. */
export type Answer = { data: unknown } | { denied: ReadError };
export type Key = readonly [scope: string, path: string];

const Reader = createContext(false);
const refusals = [401, 403, 404];

/**
 * The cache of the signed-in person's reads. It lives in memory and only while their screens do: signing out, or another
 * person signing in, begins an empty one, and an answer still on its way to the first is lost with theirs.
 */
export function PrivateReads({ userId, children }: { userId: string; children: ReactNode }) {
    return (
        <SWRConfig key={userId} value={{ provider: () => new Map() }}>
            <Reader.Provider value={true}>{children}</Reader.Provider>
        </SWRConfig>
    );
}

export async function read([, path]: Key): Promise<Answer> {
    const response = await fetch(path, { cache: "no-store" });
    if (response.ok) return { data: await response.json() };
    const { status, code } = await readFailure(response);
    const error = new ReadError(status, code);
    if (refusals.includes(error.status)) return { denied: error };
    throw error;
}

export type ReadOptions = {
    /** Reads nothing while false, and answers with no data. What was read stays for the next time. */
    enabled?: boolean;
    /** Keeps the data on screen as it is: nothing is read and `refresh` does nothing. Ending it reads again at once. */
    paused?: boolean;
    /** Milliseconds between one answer and the next read, while the tab is visible. Read once by default. */
    every?: number;
    /** Whether returning to the browser tab reads again. True by default; false when each read spends an external budget. */
    onFocus?: boolean;
};

export function useOwner(scope: ReadScope) {
    if (!useContext(Reader)) throw new Error("usePrivateRead needs <PrivateReads> above it: without it the cache is everyone's");
    if (scope === "instance") return scope;
    return "churchId" in scope ? `church:${scope.churchId}` : `link:${scope.linkId}`;
}

export function configFor(every: number, paused: boolean, onFocus = true): SWRConfiguration {
    const options: SWRConfiguration = { refreshInterval: every, isPaused: () => paused, revalidateOnFocus: onFocus };
    // SWR stops the poll at an error, and its own retries grow up to half an hour apart: a poll keeps its pace
    if (every) options.onErrorRetry = (_error, _key, _config, retry, attempt) => void setTimeout(() => void retry(attempt), every);
    return options;
}

/** After signing out the cache is gone, and SWR fails to write in it: there is nobody left to tell, or to show it to. */
export const signedOut = () => undefined;

/** Reads `id` again when its pause ends, which SWR does not do. */
export function useResume(id: string, paused: boolean, refresh: () => Promise<unknown>) {
    const held = useRef<string | null>(null);
    useEffect(() => {
        if (!paused && held.current === id) void refresh();
        held.current = paused ? id : null;
    }, [id, paused, refresh]);
}

/**
 * Reads a `GET` of `/api/v1` from the browser, for what must be read again after the page: a poll, or what waits for the
 * person to ask. First data comes from the page. It reads again when the tab or the connection comes back.
 *
 * - A lost read keeps the data beside its `error` and is repeated.
 * - `401`, `403` and `404` (`denied`) hide the data at once and stop the poll until the person comes back to the tab.
 * - `refresh` reads again now. `forget` drops what was read too, when something here knows better.
 */
export function usePrivateRead<T>(
    scope: ReadScope,
    path: string,
    { enabled = true, paused = false, every = 0, onFocus = true }: ReadOptions = {},
) {
    const owner = useOwner(scope);
    const [stopped, setStopped] = useState(false);
    const {
        data: answer,
        error,
        isLoading,
    } = useSWR<Answer, Error, Key | null>(enabled ? [owner, path] : null, read, configFor(stopped || paused ? 0 : every, paused, onFocus));
    const denied = answer && "denied" in answer ? answer.denied : undefined;
    if (stopped !== !!denied) setStopped(!!denied);

    const { mutate } = useSWRConfig();
    const forget = useCallback(() => void mutate([owner, path], undefined).catch(signedOut), [mutate, owner, path]);
    const refresh = useCallback(() => mutate([owner, path]).catch(signedOut), [mutate, owner, path]);
    useResume(path, paused, refresh);
    return {
        data: answer && "data" in answer ? (answer.data as T) : undefined,
        denied: !!denied,
        error: denied ?? error,
        isLoading,
        refresh,
        forget,
    };
}

/**
 * The cache itself, for what learns something about data that is not on screen, such as a reply that arrives in a
 * conversation the person left. Whatever shows the same address renders with it.
 */
export function usePrivateCache(scope: ReadScope) {
    const owner = useOwner(scope);
    const { cache, mutate } = useSWRConfig();
    return useMemo(
        () => ({
            /** What was read or written, or undefined. */
            peek: <T,>(path: string) => {
                const answer = cache.get(unstable_serialize([owner, path]))?.data as Answer | undefined;
                return answer && "data" in answer ? (answer.data as T) : undefined;
            },
            /** Changes what was read. A read on its way is lost, since it began before; a refusal stays. */
            write: <T,>(path: string, change: (data: T | undefined) => T) =>
                void mutate<Answer>(
                    [owner, path],
                    (answer) => (answer && "denied" in answer ? answer : { data: change(answer?.data as T | undefined) }),
                    { revalidate: false },
                ).catch(signedOut),
            /** Reads without keeping it, to compare with what is here before writing. Fails with `ReadError`. */
            read: async <T,>(path: string) => {
                const answer = await read([owner, path]);
                if ("denied" in answer) throw answer.denied;
                return answer.data as T;
            },
            /** Reads again what is on screen. */
            refresh: (path: string) => mutate([owner, path]).catch(signedOut),
        }),
        [cache, mutate, owner],
    );
}
