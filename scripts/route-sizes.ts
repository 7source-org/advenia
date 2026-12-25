import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { areaNamespaces, namespacesAround } from "../src/i18n/areas";

// Compares the first JavaScript of each route, after gzip, with the size recorded in scripts/route-sizes.json, and the
// messages of the page with the most, which travel in the HTML, with a limit of their own. Reads the last production build:
//   npm run check:sizes                          → fails when a route grew by more than 5 KB, is new or is gone
//   npm run check:sizes -- --record "<reason>"   → records what the check reports, and every route that got lighter

const RECORD_FILE = "scripts/route-sizes.json";
/** Written by `next build`: the chunks each route loads first. */
const STATS_FILE = ".next/diagnostics/route-bundle-stats.json";
const KB = 1024;
const ALLOWED_GROWTH = 5 * KB;

/** Sizes in bytes, after gzip. */
type SizeRecord = {
    messages: { limit: number; reason: string };
    routes: Record<string, { size: number; reason?: string }>;
};

const inKb = (bytes: number) => `${(bytes / KB).toFixed(1)} KB`;
const gzipSize = (content: string | Buffer) => gzipSync(content).length;

const readRecord = (root: string): SizeRecord => JSON.parse(readFileSync(path.join(root, RECORD_FILE), "utf8"));

function measureRoutes(root: string): Map<string, number> {
    const statsFile = path.join(root, STATS_FILE);
    if (!existsSync(statsFile)) throw new Error(`${STATS_FILE} is missing: run \`npm run build\` first.`);
    const stats: { route: string; firstLoadChunkPaths: string[] }[] = JSON.parse(readFileSync(statsFile, "utf8"));

    // Most chunks are shared: each one is compressed once
    const chunkSizes = new Map<string, number>();
    const chunkSize = (chunk: string) => {
        const size = chunkSizes.get(chunk) ?? gzipSize(readFileSync(path.join(root, chunk)));
        chunkSizes.set(chunk, size);
        return size;
    };
    return new Map(
        stats.map(({ route, firstLoadChunkPaths }) => [route, firstLoadChunkPaths.reduce((total, chunk) => total + chunkSize(chunk), 0)]),
    );
}

/** For each language, the page that receives the most messages (src/i18n/areas.ts), with their size. */
function heaviestMessages(root: string): { locale: string; area: string; size: number }[] {
    const directory = path.join(root, "messages");
    return readdirSync(directory)
        .filter((file) => file.endsWith(".json"))
        .map((file) => {
            const catalog: Record<string, unknown> = JSON.parse(readFileSync(path.join(directory, file), "utf8"));
            const sizes = Object.keys(areaNamespaces).map((area) => {
                const sent = Object.fromEntries(namespacesAround(area).map((namespace) => [namespace, catalog[namespace]]));
                return { locale: path.basename(file, ".json"), area, size: gzipSize(JSON.stringify(sent)) };
            });
            return sizes.reduce((heaviest, current) => (current.size > heaviest.size ? current : heaviest));
        });
}

/** What is wrong with the sizes of the build in `root`, each with what to do about it. Empty: nothing. */
export function checkSizes(root: string): string[] {
    const record = readRecord(root);
    const routes = measureRoutes(root);
    const problems: string[] = [];

    for (const [route, size] of routes) {
        const recorded = record.routes[route]?.size;
        if (recorded === undefined) {
            problems.push(
                `${route}: its first JavaScript is ${inKb(size)} and has no recorded size. ` +
                    `Record it in ${RECORD_FILE}: npm run check:sizes -- --record "<reason>"`,
            );
        } else if (size > recorded + ALLOWED_GROWTH) {
            problems.push(
                `${route}: its first JavaScript grew from ${inKb(recorded)} to ${inKb(size)}, more than the ` +
                    `${inKb(ALLOWED_GROWTH)} allowed. Make it lighter or, if the weight is worth it, raise its size in ` +
                    `${RECORD_FILE} with the reason: npm run check:sizes -- --record "<reason>"`,
            );
        }
    }
    for (const route of Object.keys(record.routes)) {
        if (!routes.has(route)) {
            problems.push(
                `${route}: recorded, but the build no longer has this route. Remove it from ${RECORD_FILE}, ` +
                    "by hand or with: npm run check:sizes -- --record",
            );
        }
    }
    for (const { locale, area, size } of heaviestMessages(root)) {
        if (size > record.messages.limit) {
            problems.push(
                `The messages in ${locale} of ${area} are ${inKb(size)}, above the limit of ${inKb(record.messages.limit)}. Send fewer ` +
                    `to the browser (src/i18n/areas.ts) or, if the weight is worth it, raise messages.limit in ${RECORD_FILE} with the reason.`,
            );
        }
    }
    return problems;
}

/**
 * Records what `checkSizes` reports about routes, and lowers those that got lighter. Growth within the limit stays
 * unrecorded, so that small steps still add up to a failure. The limit of the messages only changes by hand.
 */
export function recordSizes(root: string, reason?: string) {
    const { messages, routes: recorded } = readRecord(root);
    const routes: SizeRecord["routes"] = {};
    const measured = [...measureRoutes(root)].sort(([a], [b]) => (a < b ? -1 : 1));

    for (const [route, size] of measured) {
        const current = recorded[route];
        if (current && size < current.size) {
            routes[route] = { size };
        } else if (current && size <= current.size + ALLOWED_GROWTH) {
            routes[route] = current;
        } else {
            if (!reason) throw new Error(`${route} is new or heavier: give the reason, --record "<reason>".`);
            routes[route] = { size, reason };
        }
    }
    writeFileSync(path.join(root, RECORD_FILE), `${JSON.stringify({ messages, routes }, null, 4)}\n`);
}

function main() {
    const [option, reason] = process.argv.slice(2);
    if (option !== undefined && option !== "--record") throw new Error(`Unknown option: ${option}`);
    if (option === "--record") recordSizes(process.cwd(), reason?.trim());

    const problems = checkSizes(process.cwd());
    if (problems.length > 0) throw new Error(`Sizes after gzip:\n\n${problems.join("\n\n")}`);
    console.log("The first JavaScript of every route and the messages are within their recorded sizes.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        main();
    } catch (error) {
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
    }
}
