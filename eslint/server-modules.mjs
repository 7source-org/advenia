import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const SOURCE_ROOT = path.resolve(import.meta.dirname, "../src");

/** Whether a module (a path without its extension) starts with "use server": everything it exports is a Server Action. */
function isServerModule(base) {
    const file = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((name) => existsSync(name) && statSync(name).isFile());
    // Read at every import, not cached: an editor's lint server outlives the change that adds the directive
    return file !== undefined && /^\s*(?:(?:\/\/.*|\/\*[\s\S]*?\*\/)\s*)*["']use server["']/.test(readFileSync(file, "utf8"));
}

/** Whether what `source` (the literal of an import or export) names, seen from `filename`, is a module of Server Actions. */
export function fromServerModule(source, filename) {
    if (typeof source?.value !== "string") return false;
    if (source.value.startsWith("@/")) return isServerModule(path.join(SOURCE_ROOT, source.value.slice(2)));
    return source.value.startsWith(".") && isServerModule(path.resolve(path.dirname(filename), source.value));
}
