import { expect, it } from "vitest";
import type { DownloadFile } from "@/lib/api/download";
import { largeChurch } from "@test/db/large-church";
import { measured } from "@test/helpers/measured";
import {
    REPORT_FORMATS,
    REPORT_KINDS,
    type ReportFileFormat,
    type ReportFormat,
    type ReportKind,
    frequencyQuery,
    participationQuery,
    schedulesQuery,
    swapHistoryQuery,
} from "./schemas";
import {
    frequencyFile,
    frequencyReport,
    participationFile,
    participationReport,
    schedulesFile,
    schedulesReport,
    swapHistoryFile,
    swapHistoryReport,
} from "./service";

// Reports stay fast and bounded in memory for a large Church over the longest period they take: it guards
// the one-year limit and the in-memory xlsx and PDF.

const MAX_SECONDS = 10;
const MAX_HEAP_GROWTH_MB = 512;
const YEAR = { from: "2028-01-01", to: "2028-12-31" }; // a leap year: the 366 days a Report takes at most

type Church = Awaited<ReturnType<typeof largeChurch>>["context"];

/** Each Report: how it is asked for in a format, and how many entries it lists. */
const REPORTS: Record<
    ReportKind,
    (
        context: Church,
        format: ReportFormat,
    ) => Promise<{ entries: number; report: unknown; file: (format: ReportFileFormat) => Promise<DownloadFile> }>
> = {
    schedules: async (context, format) => {
        const report = await schedulesReport(context, schedulesQuery.parse(YEAR), format);
        return { entries: report.services.length, report, file: (as) => schedulesFile(context, report, as) };
    },
    participation: async (context, format) => {
        const report = await participationReport(context, participationQuery.parse(YEAR), format);
        return { entries: report.rows.length, report, file: (as) => participationFile(context, report, as) };
    },
    frequency: async (context, format) => {
        const report = await frequencyReport(context, frequencyQuery.parse(YEAR), format);
        return { entries: report.ministries.length, report, file: (as) => frequencyFile(context, report, as) };
    },
    swaps: async (context, format) => {
        const report = await swapHistoryReport(context, swapHistoryQuery.parse(YEAR), format);
        return { entries: report.rows.length, report, file: (as) => swapHistoryFile(context, report, as) };
    },
};

it("generates every Report in every format for a large Church over a full year within the time and memory limits", async () => {
    const { context, counts } = await largeChurch(2028);
    // A large Church: a year of Services, three a week, across six Ministries, and about 300 people
    expect(counts.services).toBeGreaterThanOrEqual(156);
    expect(counts.schedules).toBe(counts.services * 6);
    expect(counts.people).toBe(300);
    expect(counts.swaps).toBeGreaterThan(500);

    const measurements: {
        report: ReportKind;
        format: ReportFormat;
        entries: number;
        bytes: number;
        seconds: number;
        heapGrowthMb: number;
    }[] = [];
    for (const kind of REPORT_KINDS) {
        for (const format of REPORT_FORMATS) {
            const { result, seconds, heapGrowthMb } = await measured(async () => {
                const { entries, report, file } = await REPORTS[kind](context, format);
                const bytes =
                    format === "json"
                        ? Buffer.byteLength(JSON.stringify(report))
                        : (await new Response((await file(format)).body).arrayBuffer()).byteLength;
                return { entries, bytes };
            });
            measurements.push({ report: kind, format, ...result, seconds: Number(seconds.toFixed(2)), heapGrowthMb });
        }
    }

    const lines = measurements.map(
        ({ report, format, entries, bytes, seconds, heapGrowthMb }) =>
            `  ${report.padEnd(14)}${format.padEnd(6)}${String(entries).padStart(5)} entries ${String(Math.round(bytes / 1024)).padStart(6)} KB ${seconds.toFixed(2).padStart(6)} s ${String(heapGrowthMb).padStart(4)} MB`,
    );
    process.stdout.write(
        `Reports over a year (limits: ${MAX_SECONDS} s, ${MAX_HEAP_GROWTH_MB} MB of heap growth), ${JSON.stringify(counts)}\n${lines.join("\n")}\n`,
    );

    // Each Report covers the whole Church, so the limits are met by real work
    const entriesOf = (kind: ReportKind) => [
        ...new Set(measurements.filter(({ report }) => report === kind).map(({ entries }) => entries)),
    ];
    expect(entriesOf("schedules")).toEqual([counts.services]);
    expect(entriesOf("frequency")).toEqual([6]);
    expect(entriesOf("swaps")).toEqual([counts.swaps]);
    expect(entriesOf("participation")[0]).toBeGreaterThan(250);
    expect(measurements.filter(({ seconds }) => seconds >= MAX_SECONDS)).toEqual([]);
    expect(measurements.filter(({ heapGrowthMb }) => heapGrowthMb >= MAX_HEAP_GROWTH_MB)).toEqual([]);
}, 180_000);
