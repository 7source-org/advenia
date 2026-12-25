import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "../..");

/** Many screens share the same files: each is read and searched once. */
export function once<Result>(find: (file: string) => Result): (file: string) => Result {
    const found = new Map<string, Result>();
    return (file) => {
        if (!found.has(file)) found.set(file, find(file));
        return found.get(file)!;
    };
}

const read = once((file) => readFileSync(path.join(root, file), "utf8"));

/** `client` or `server`, from the `"use …"` at the top of the file */
const directiveOf = once((file) => /^\s*["']use (client|server)["']/.exec(read(file))?.[1]);

/** `@/lib/utils` or `./utils`, imported by `file`, as `src/lib/utils.ts`; a package keeps its name. */
function resolveImport(file: string, from: string): string {
    const target = from.startsWith("@/") ? `src/${from.slice(2)}` : from.startsWith(".") && path.join(path.dirname(file), from);
    const found =
        target &&
        ["", ".ts", ".tsx", "/index.ts"]
            .map((end) => target + end)
            .find((name) => /\.tsx?$/.test(name) && existsSync(path.join(root, name)));
    return found || from;
}

/** What a file of `src/` imports when it loads: types left out. */
export const staticImports = once((file): string[] => {
    const imports: string[] = [];
    for (const [, names, from] of read(file).matchAll(/^(?:import|export)\s+(?!type\b)(?:([^"';=]*?)\s+from\s+)?["']([^"']+)["']/gm)) {
        const listed = names?.match(/^\{([\s\S]*)\}$/)?.[1];
        if (listed && listed.split(",").every((name) => !name.trim() || /^\s*type\s/.test(name))) continue;
        imports.push(resolveImport(file, from!));
    }
    return imports;
});

/** What a file loads later, on demand: `import("./form")`. */
export const dynamicImports = once((file): string[] =>
    [...read(file).matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)].map(([, from]) => resolveImport(file, from!)),
);

const allImports = once((file) => [...staticImports(file), ...dynamicImports(file)]);

/** The packages and files that come with a client file: its static imports and theirs, types and Server Actions left out. */
export function loadedWith(entry: string): Set<string> {
    const loaded = new Set([entry]);
    for (const file of loaded) {
        if (!file.startsWith("src/") || directiveOf(file) === "server") continue;
        for (const name of staticImports(file)) loaded.add(name);
    }
    return loaded;
}

/**
 * The files that run in the browser under a page, a layout or another file rendered by the server: its Client Components and all
 * they load, at once or on demand.
 */
export const clientFilesUnder = once((entry): Set<string> => {
    const onServer = new Set<string>();
    const inBrowser = new Set<string>();

    const visit = (file: string, fromClient: boolean) => {
        if (!file.startsWith("src/") || directiveOf(file) === "server") return;
        const client = fromClient || directiveOf(file) === "client";
        const seen = client ? inBrowser : onServer;
        if (seen.has(file)) return;
        seen.add(file);
        for (const name of allImports(file)) visit(name, client);
    };
    visit(entry, false);
    return inBrowser;
});
