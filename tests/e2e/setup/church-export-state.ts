import { db } from "@/lib/db";
import { logger } from "@/lib/logger";

// Puts a ready export of a Church back in progress, into failure, or past its seven days (`<id>:<state>`): states a test can't
// hold still, or wait for, on the real clock.
const [id, state] = (process.argv[2] ?? "").split(":");
const changes = {
    generating: { status: "generating" },
    failed: { status: "failed", failureCode: "CHURCH_EXPORT_FAILED", fileKey: null, size: null, readyAt: null, expiresAt: null },
    outdated: { expiresAt: new Date(Date.now() - 60_000) },
} as const;
if (!id || !state || !(state in changes)) throw new Error("A test export id and a state are required");

db.churchExport
    .update({ where: { id }, data: changes[state as keyof typeof changes], select: { id: true } })
    .finally(() => db.$disconnect())
    .catch((error: unknown) => {
        logger.error({ err: error }, "test export state change failed");
        process.exitCode = 1;
    });
