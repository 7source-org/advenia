import { localHour } from "@/features/services/local-time";
import { reconcileChurchServiceTimeZoneRules } from "@/features/services/service";
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";

const [, , churchId, localDate] = process.argv;
if (!churchId || !localDate) throw new Error("A test Church and local date are required");

reconcileChurchServiceTimeZoneRules(churchId, {
    version: "9998b",
    resolve: (date, time, zone) => {
        const hour = localHour(date, time, zone);
        if (date.toString() !== localDate) return hour;
        if (time === "09:00") return { ...hour, instant: null, offsets: ["+04:00", "+03:00"] };
        if (time === "10:00") return { ...hour, instant: null, offsets: [] };
        return hour;
    },
})
    .finally(() => db.$disconnect())
    .catch((error: unknown) => {
        logger.error({ err: error }, "test time zone reconciliation failed");
        process.exitCode = 1;
    });
