// What some work costs in time and memory, for the performance tests (`performance.db.test.ts`).
import { GCProfiler, setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

const megabytes = (bytes: number) => Math.round(bytes / 1024 / 1024);

/** Collects garbage now: the heap's size afterwards is what is really held. */
setFlagsFromString("--expose-gc");
const collectGarbage = runInNewContext("gc") as () => void;

/**
 * Runs `work` and measures it: its seconds, and how far the heap grew at its highest above where it started, garbage
 * not yet collected included (its size before each collection, and at the end): never less than what the work held.
 * Buffers live outside the heap and aren't counted.
 */
export async function measured<T>(work: () => Promise<T>) {
    collectGarbage();
    const before = process.memoryUsage().heapUsed;
    const profiler = new GCProfiler();
    profiler.start();
    const start = performance.now();
    const result = await work();
    const seconds = (performance.now() - start) / 1000;
    const after = process.memoryUsage().heapUsed;
    const collections = profiler.stop()?.statistics ?? [];
    const peak = Math.max(after, ...collections.map(({ beforeGC }) => beforeGC.heapStatistics.usedHeapSize));
    return { result, seconds, heapGrowthMb: megabytes(peak - before) };
}
