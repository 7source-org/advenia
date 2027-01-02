import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync("docs/docker-hub.md", "utf8");
const variables = [...readFileSync("src/lib/env.ts", "utf8").matchAll(/^ {4}([A-Z][A-Z0-9_]+):/gm)].map((match) => match[1]);

/** Set by the image itself, or only for automated tests: whoever installs Advenia never changes them. */
const internal = [
    "NODE_ENV",
    "NEXT_MANUAL_SIG_HANDLE",
    "ASSISTANT_DOCS_ALLOW_LOCAL_URL",
    "ASSISTANT_WEB_ALLOW_LOCAL_ORIGINS",
    "META_GRAPH_API_URL",
    "META_ALLOW_LOCAL_URLS",
    "API_CHECK_DOCUMENTED_STATUS",
];

describe("the Docker Hub page (docs/docker-hub.md)", () => {
    const documented = page
        .split("\n")
        .filter((line) => line.startsWith("| `"))
        .flatMap((line) => [...line.split("|")[1].matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map((match) => match[1]));

    it("documents exactly the variables of src/lib/env.ts that an installation may set", () => {
        expect(documented.toSorted()).toEqual(variables.filter((name) => !internal.includes(name)).toSorted());
    });

    it("fits Docker Hub's limit, above which the text is cut", () => {
        expect(Buffer.byteLength(page)).toBeLessThan(25_000);
    });
});
