import { UNDOCUMENTED_STATUS } from "../../../src/lib/api/documented-status";
import { serverLogSinceMark } from "./server-log";

// Runs once after the tests. The server under test (API_CHECK_DOCUMENTED_STATUS in tests/e2e/server.env) logged every
// /api/v1 response whose status the route's OpenAPI operation leaves out: the run fails on them, so a missing 400, 404
// or 409 in `openapi.ts` is found here, not in review.
export default function globalTeardown() {
    const found = new Set<string>();
    for (const line of serverLogSinceMark() ?? []) {
        const response = new RegExp(`${UNDOCUMENTED_STATUS}: ([A-Z]+ \\S+ → \\d+)`).exec(line)?.[1];
        if (response) found.add(response);
    }
    if (found.size) {
        throw new Error(
            `Responses missing from the routes' OpenAPI documentation (add them to the route's openapi.ts):\n${[...found].toSorted().join("\n")}`,
        );
    }
}
