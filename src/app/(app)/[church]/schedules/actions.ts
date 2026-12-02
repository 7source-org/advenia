"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type SaveCoverageInput, type ScheduleKey, saveCoverageSchema, scheduleParams } from "@/features/schedules/schemas";
import { saveCoverage } from "@/features/schedules/service";
import { runAction } from "@/lib/action";
import { recordVersionSchema } from "@/lib/api/concurrency";
import { requireActor } from "@/lib/auth";

export async function saveCoverageAction(churchId: string, key: ScheduleKey, input: SaveCoverageInput, version: string) {
    return runAction(async () => {
        const { id, ...schedule } = scheduleParams.parse({ id: churchId, ...key });
        const context = await resolveChurchContext(await requireActor(), { id });
        const changes = saveCoverageSchema(await getTranslations("Validation")).parse(input);
        await saveCoverage(context, schedule, changes, recordVersionSchema.parse(version));
        revalidatePath(`/${context.church.slug}/schedules`);
    });
}
