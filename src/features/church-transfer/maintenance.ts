import { getLogger } from "@/lib/logger";

// What the daily clean-ups of Church exports and imports share.

/**
 * Without a change for this long, an export or import in progress has no job behind it anymore: longer than one run of
 * the job may take (`expireInSeconds` in src/lib/jobs/definitions.ts), and each run marks the row as it goes.
 */
export const ABANDONED_MS = 2 * 60 * 60 * 1000;
/** Files erased by one run of the maintenance job, which runs again the next day for the rest. */
export const MAX_ERASED = 1000;

/**
 * Erases the file of each row and returns the ids of those whose file is gone. One at a time and each on its own, as
 * the storage may refuse any of them: a failure is logged and stops no other, its row kept as it was to be tried again.
 */
export async function eraseEach<Row extends { id: string }>(
    rows: Row[],
    erase: (row: Row) => Promise<unknown>,
    entity: "churchExport" | "churchImport",
): Promise<string[]> {
    const erased: string[] = [];
    for (const row of rows) {
        try {
            await erase(row);
            erased.push(row.id);
        } catch (error) {
            (await getLogger()).warn({ err: error, entity, entityId: row.id }, "failed to erase a Church transfer's file");
        }
    }
    return erased;
}
