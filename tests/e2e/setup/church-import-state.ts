import { db } from "@/lib/db";
import { logger } from "@/lib/logger";

// Puts a Church import that ended back in progress, or into failure (`<id>:<state>`): states a test can't hold still, or
// that only a file damaged far into it, too large for a test, would bring.
const [id, state] = (process.argv[2] ?? "").split(":");
const changes = {
    importing: { status: "importing", churchId: null, finishedAt: null },
    failed: { status: "failed", failureCode: "CHURCH_IMPORT_CORRUPTED", churchId: null, finishedAt: new Date() },
} as const;
if (!id || !state || !(state in changes)) throw new Error("A test import id and a state are required");

db.churchImport
    .update({ where: { id }, data: changes[state as keyof typeof changes], select: { id: true } })
    .finally(() => db.$disconnect())
    .catch((error: unknown) => {
        logger.error({ err: error }, "test import state change failed");
        process.exitCode = 1;
    });
