import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";

// Makes every read of one table wait from the line "held" until this script's input ends, and for two seconds at least, as a
// slow database would. Held for 4 s at most: a transaction that waits ends after 5. Used through `while-table-waits.ts`.
const table = process.argv[2];
if (table !== "unavailability" && table !== "assistantInstance") throw new Error(`Not a table a test holds: ${table}`);
db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`LOCK TABLE "${table}" IN ACCESS EXCLUSIVE MODE`);
    process.stdout.write("held\n");
    process.stdin.resume();
    await Promise.race([Promise.all([once(process.stdin, "end"), wait(2000)]), wait(4000, null, { ref: false })]);
    process.stdin.destroy();
})
    .finally(() => db.$disconnect())
    .catch((error: unknown) => {
        logger.error({ err: error }, "holding a table failed");
        process.exitCode = 1;
    });
