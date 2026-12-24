import { db } from "@/lib/db";
import { logger } from "@/lib/logger";

// Makes the page of a published Schedule fail to be read ("break"), or be read again ("repair"): its deadline stops being
// a date. Nothing else reads it meanwhile (reminders search deadlines by day).
const [, , serviceId, ministryId, state] = process.argv;
if (!serviceId || !ministryId || !["break", "repair"].includes(state ?? "")) throw new Error("Service id, Ministry id, break|repair");

db.schedule
    .updateMany({
        where: { serviceId, ministryId, status: "published" },
        data: { confirmationDeadlineDate: state === "break" ? "not-a-date" : null },
    })
    .then(({ count }) => {
        if (count !== 1) throw new Error(`${count} Schedules changed`);
    })
    .finally(() => db.$disconnect())
    .catch((error: unknown) => {
        logger.error({ err: error }, "test schedule change failed");
        process.exitCode = 1;
    });
