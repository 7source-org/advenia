import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";

// Makes every read of the Unavailabilities wait from the line "held" until this script's input ends, and for two seconds at
// least, as a slow database would. On Church Home only the Ministry attention reads them. Held for 4 s at most: a transaction
// that waits ends after 5.
db.$transaction(async (tx) => {
    await tx.$executeRaw`LOCK TABLE "unavailability" IN ACCESS EXCLUSIVE MODE`;
    process.stdout.write("held\n");
    process.stdin.resume();
    await Promise.race([Promise.all([once(process.stdin, "end"), wait(2000)]), wait(4000, null, { ref: false })]);
    process.stdin.destroy();
})
    .finally(() => db.$disconnect())
    .catch((error: unknown) => {
        logger.error({ err: error }, "holding the Unavailabilities failed");
        process.exitCode = 1;
    });
