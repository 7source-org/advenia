import { db } from "@/lib/db";
import { logger } from "@/lib/logger";

// Makes the Person look told about an Assignment 30 days ago, so a reminder due now is not held back as following
// their Notification too closely (the e2e server runs on the real clock).
const [, , assignmentId] = process.argv;
if (!assignmentId) throw new Error("A test Assignment id is required");

db.communicatedAssignment
    .updateMany({ where: { assignmentId }, data: { communicatedAt: new Date(Date.now() - 30 * 24 * 3_600_000) } })
    .then(({ count }) => {
        if (!count) throw new Error("The Assignment was not told yet");
    })
    .finally(() => db.$disconnect())
    .catch((error: unknown) => {
        logger.error({ err: error }, "test notification backdate failed");
        process.exitCode = 1;
    });
