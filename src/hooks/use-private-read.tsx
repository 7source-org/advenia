"use client";
import { createContext, type ReactNode, useCallback, useContext, useState } from "react";
import useSWR, { SWRConfig, type SWRConfiguration, useSWRConfig } from "swr";
import { readFailure } from "@/lib/api/browser";

// The only module that imports SWR (lint): what it reads is private to a person and to a Church, and SWR's own defaults
// would show it to the next one. See .claude/rules/ui.md.

/** Whose data an address answers with. By id: a slug can pass to another Church. */
export type ReadScope = { churchId: string } | { linkId: string };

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
type Answer = { data: unknown } | { denied: ReadError };
type Key = readonly [scope: string, path: string];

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

async function read([, path]: Key): Promise<Answer> {
    const response = await fetch(path, { cache: "no-store" });
    if (response.ok) return { data: await response.json() };
    const { status, code } = await readFailure(response);
    const error = new ReadError(status, code);
    if (refusals.includes(error.status)) return { denied: error };
    throw error;
}

type Options = {
    /** Reads nothing while false, and answers with no data. What was read stays for the next time. */
    enabled?: boolean;
    /** Milliseconds between one answer and the next read, while the tab is visible. Read once by default. */
    every?: number;
};

/**
 * Reads a `GET` of `/api/v1` from the browser, for what must be read again after the page: a poll, or what waits for the
 * person to ask. First data comes from the page. It reads again when the tab or the connection comes back.
 *
 * - A lost read keeps the data beside its `error` and is repeated.
 * - `401`, `403` and `404` (`denied`) hide the data at once and stop the poll until the person comes back to the tab.
 * - `forget` drops what was read, when something here knows better, and reads it again if it is still wanted.
 */
export function usePrivateRead<T>(scope: ReadScope, path: string, { enabled = true, every = 0 }: Options = {}) {
    if (!useContext(Reader)) throw new Error("usePrivateRead needs <PrivateReads> above it: without it the cache is everyone's");
    const owner = "churchId" in scope ? `church:${scope.churchId}` : `link:${scope.linkId}`;
    const [stopped, setStopped] = useState(false);
    const options: SWRConfiguration<Answer> = { refreshInterval: stopped ? 0 : every };
    // SWR stops the poll at an error, and its own retries grow up to half an hour apart: a poll keeps its pace
    if (every) options.onErrorRetry = (_error, _key, _config, retry, attempt) => void setTimeout(() => void retry(attempt), every);
    const { data: answer, error, isLoading } = useSWR<Answer, Error, Key | null>(enabled ? [owner, path] : null, read, options);
    const denied = answer && "denied" in answer ? answer.denied : undefined;
    if (stopped !== !!denied) setStopped(!!denied);

    const { mutate } = useSWRConfig();
    const forget = useCallback(() => void mutate([owner, path], undefined), [mutate, owner, path]);
    return {
        data: answer && "data" in answer ? (answer.data as T) : undefined,
        denied: !!denied,
        error: denied ?? error,
        isLoading,
        forget,
    };
}
