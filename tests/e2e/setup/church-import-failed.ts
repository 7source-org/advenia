import { db } from "@/lib/db";
import { logger } from "@/lib/logger";

// Makes a Church import that ended one that failed, as a file damaged far into it does: too large a file for a test.
const id = process.argv[2];
if (!id) throw new Error("A test import id is required");

db.churchImport
    .update({ where: { id }, data: { status: "failed", failureCode: "CHURCH_IMPORT_CORRUPTED", churchId: null }, select: { id: true } })
    .finally(() => db.$disconnect())
    .catch((error: unknown) => {
        logger.error({ err: error }, "test import state change failed");
        process.exitCode = 1;
    });
