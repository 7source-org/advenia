import { expect, it } from "vitest";
import type { DownloadFile } from "@/lib/api/download";
import { largeChurch } from "@test/db/large-church";
import { measured } from "@test/helpers/measured";
import { readPdf } from "@test/helpers/pdf";
import { monthlyScheduleSheets, unifiedScheduleSheets } from "./service";

// A month's notice-board sheets stay fast and bounded in memory for a large Church, within the
// limits of the Reports: they are laid out in memory, while the request waits.

const MAX_SECONDS = 10;
const MAX_HEAP_GROWTH_MB = 512;

it("generates each batch of a large Church's month within the time and memory limits", async () => {
    const { context } = await largeChurch(2028);
    const batches: Record<string, () => Promise<DownloadFile>> = {
        "every Ministry": () => monthlyScheduleSheets(context, "2028-07"),
        "every Service": () => unifiedScheduleSheets(context, "2028-07"),
    };

    const measurements: { batch: string; pages: number; seconds: number; heapGrowthMb: number }[] = [];
    for (const [batch, generate] of Object.entries(batches)) {
        const { result, seconds, heapGrowthMb } = await measured(async () => new Response((await generate()).body).arrayBuffer());
        const { pages } = await readPdf(new Uint8Array(result));
        measurements.push({ batch, pages: pages.length, seconds: Number(seconds.toFixed(2)), heapGrowthMb });
    }

    const lines = measurements.map(
        ({ batch, pages, seconds, heapGrowthMb }) =>
            `  ${batch.padEnd(16)}${String(pages).padStart(4)} pages ${seconds.toFixed(2).padStart(6)} s ${String(heapGrowthMb).padStart(4)} MB`,
    );
    process.stdout.write(`Sheets of a month (limits: ${MAX_SECONDS} s, ${MAX_HEAP_GROWTH_MB} MB of heap growth)\n${lines.join("\n")}\n`);

    // Six Ministries and the month's thirteen or more Services, each on a page at least, so the limits are met by real work
    expect(measurements[0]!.pages).toBeGreaterThanOrEqual(6);
    expect(measurements[1]!.pages).toBeGreaterThanOrEqual(13);
    expect(measurements.filter(({ seconds }) => seconds >= MAX_SECONDS)).toEqual([]);
    expect(measurements.filter(({ heapGrowthMb }) => heapGrowthMb >= MAX_HEAP_GROWTH_MB)).toEqual([]);
}, 180_000);
