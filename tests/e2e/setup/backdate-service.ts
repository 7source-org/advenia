import { db } from "@/lib/db";
import { logger } from "@/lib/logger";

const [, , serviceId] = process.argv;
if (!serviceId) throw new Error("A test Service id is required");

const start = new Date(Date.now() - 48 * 3_600_000);
const end = new Date(start.getTime() + 2 * 3_600_000);
const localDate = start.toISOString().slice(0, 10);

db.service
    .update({
        where: { id: serviceId },
        data: { localDate, startsAt: start, endsAt: end },
    })
    .finally(() => db.$disconnect())
    .catch((error: unknown) => {
        logger.error({ err: error }, "test service backdate failed");
        process.exitCode = 1;
    });
