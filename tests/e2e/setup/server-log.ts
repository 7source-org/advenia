import { existsSync, readFileSync, statSync } from "node:fs";

// The log of the server under test, when this run can read it: the one scripts/e2e-prod.sh starts
// (E2E_SERVER_LOG) or the dev server playwright.config.ts starts. A server given by E2E_BASE_URL alone (the CI's
// container) logs elsewhere: the CI checks it in its own step.
const file = process.env.E2E_SERVER_LOG ?? (process.env.E2E_BASE_URL ? undefined : ".next/e2e-dev-server.log");

/** Where this run's lines start: a reused dev server keeps the lines of earlier runs. */
export function markServerLog() {
    process.env.E2E_SERVER_LOG_START = String(file && existsSync(file) ? statSync(file).size : 0);
}

/** The lines the server logged during this run, or `undefined` when its log isn't here. */
export function serverLogSinceMark(): string[] | undefined {
    if (!file || !existsSync(file)) return undefined;
    return readFileSync(file)
        .subarray(Number(process.env.E2E_SERVER_LOG_START ?? 0))
        .toString("utf8")
        .split("\n");
}
