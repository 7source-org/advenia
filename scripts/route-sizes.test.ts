// @vitest-environment node
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkSizes, recordSizes } from "./route-sizes";

const KB = 1024;
let root: string;

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "route-sizes-"));
    mkdirSync(path.join(root, ".next/diagnostics"), { recursive: true });
    mkdirSync(path.join(root, "messages"));
    mkdirSync(path.join(root, "scripts"));
    writeMessages("en", 1 * KB);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

/** Text whose size after gzip is close to `bytes`. */
const incompressible = (bytes: number) => randomBytes(bytes).toString("base64");

/** `Common` goes to every page, unless the test says otherwise. */
function writeMessages(locale: string, bytes: number, namespace = "Common") {
    writeFileSync(path.join(root, `messages/${locale}.json`), JSON.stringify({ [namespace]: { text: incompressible(bytes) } }));
}

/** A finished build whose routes load these chunks, given by name and size after gzip. */
function build(routes: Record<string, Record<string, number>>) {
    const stats = Object.entries(routes).map(([route, chunks]) => ({
        route,
        firstLoadUncompressedJsBytes: 0,
        firstLoadChunkPaths: Object.entries(chunks).map(([name, bytes]) => {
            // Random bytes do not shrink: gzip adds 23 bytes to them, up to 16 KB (then 5 more per 16 KB)
            writeFileSync(path.join(root, ".next", name), randomBytes(bytes - 23));
            return `.next/${name}`;
        }),
    }));
    writeFileSync(path.join(root, ".next/diagnostics/route-bundle-stats.json"), JSON.stringify(stats));
}

function recorded(routes: Record<string, number>, messagesLimit = 5 * KB) {
    const file = {
        messages: { limit: messagesLimit, reason: "Start" },
        routes: Object.fromEntries(Object.entries(routes).map(([route, size]) => [route, { size }])),
    };
    writeFileSync(path.join(root, "scripts/route-sizes.json"), JSON.stringify(file));
}

const readRecord = () => JSON.parse(readFileSync(path.join(root, "scripts/route-sizes.json"), "utf8"));

describe("checkSizes", () => {
    it("passes a route 4 KB above its recorded size, adding up its chunks", () => {
        build({ "/people": { "shared.js": 90 * KB, "people.js": 14 * KB } });
        recorded({ "/people": 100 * KB });

        expect(checkSizes(root)).toEqual([]);
    });

    it("fails a route 6 KB above, naming the route, both sizes and the file to change with a reason", () => {
        build({ "/people": { "shared.js": 90 * KB, "people.js": 16 * KB }, "/swaps": { "shared.js": 90 * KB } });
        recorded({ "/people": 100 * KB, "/swaps": 90 * KB });

        const problems = checkSizes(root);

        expect(problems).toHaveLength(1);
        expect(problems[0]).toContain("/people");
        expect(problems[0]).toContain("106.0 KB");
        expect(problems[0]).toContain("100.0 KB");
        expect(problems[0]).toContain("scripts/route-sizes.json");
        expect(problems[0]).toContain("reason");
    });

    it("fails a new route with no recorded size and says how to record it", () => {
        build({ "/people": { "a.js": 10 * KB } });
        recorded({});

        expect(checkSizes(root)).toEqual([expect.stringMatching(/\/people.*10\.0 KB.*no recorded size.*npm run check:sizes -- --record/s)]);
    });

    it("fails a recorded route that no longer exists and says to remove it", () => {
        build({ "/people": { "a.js": 10 * KB } });
        recorded({ "/people": 10 * KB, "/old": 10 * KB });

        expect(checkSizes(root)).toEqual([expect.stringMatching(/\/old.*no longer.*remove.*scripts\/route-sizes\.json/is)]);
    });

    it("checks the messages of each language against their own limit", () => {
        build({ "/people": { "a.js": 10 * KB } });
        writeMessages("pt-BR", 8 * KB);
        recorded({ "/people": 10 * KB });

        expect(checkSizes(root)).toEqual([expect.stringMatching(/messages.*pt-BR.*5\.0 KB.*scripts\/route-sizes\.json/is)]);
    });

    it("counts the messages a page receives, naming the heaviest page, and not those only the server reads", () => {
        build({ "/people": { "a.js": 10 * KB } });
        recorded({ "/people": 10 * KB });

        writeMessages("en", 8 * KB, "Emails");
        expect(checkSizes(root)).toEqual([]);

        writeMessages("en", 8 * KB, "NoticeBoard");
        expect(checkSizes(root)).toEqual([
            expect.stringMatching(/messages.*en.*\[church\]\/schedules\/page.*5\.0 KB.*src\/i18n\/areas\.ts/is),
        ]);
    });

    it("asks for a build when there are no route statistics", () => {
        recorded({});

        expect(() => checkSizes(root)).toThrow("npm run build");
    });
});

describe("recordSizes", () => {
    it("writes the reason on what grew past the limit or is new, and drops routes that are gone", () => {
        build({ "/people": { "a.js": 16 * KB }, "/new": { "b.js": 5 * KB } });
        recorded({ "/people": 10 * KB, "/old": 10 * KB });

        recordSizes(root, "The People table gained a chart");

        expect(readRecord().routes).toEqual({
            "/new": { size: 5 * KB, reason: "The People table gained a chart" },
            "/people": { size: 16 * KB, reason: "The People table gained a chart" },
        });
        expect(checkSizes(root)).toEqual([]);
    });

    it("lowers a route that shrank, and leaves growth within the limit counted from the old size", () => {
        build({ "/lighter": { "a.js": 8 * KB }, "/heavier": { "b.js": 14 * KB } });
        recorded({ "/lighter": 10 * KB, "/heavier": 10 * KB });

        recordSizes(root, "The weight stage");

        expect(readRecord().routes).toEqual({ "/heavier": { size: 10 * KB }, "/lighter": { size: 8 * KB } });
    });

    it("refuses to record growth without a reason", () => {
        build({ "/people": { "a.js": 20 * KB } });
        recorded({ "/people": 10 * KB });

        expect(() => recordSizes(root)).toThrow("give the reason");
        expect(readRecord().routes).toEqual({ "/people": { size: 10 * KB } });
    });

    it("never changes the limit of the messages", () => {
        build({ "/people": { "a.js": 10 * KB } });
        writeMessages("en", 8 * KB);
        recorded({ "/people": 10 * KB });

        recordSizes(root, "More text");

        expect(readRecord().messages).toEqual({ limit: 5 * KB, reason: "Start" });
    });
});
