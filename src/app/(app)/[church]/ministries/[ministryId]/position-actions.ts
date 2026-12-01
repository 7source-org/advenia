"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { resolveChurchContext } from "@/features/churches/service";
import { type CreatePositionInput, createPositionSchema } from "@/features/positions/schemas";
import { archivePosition, createPosition, updatePosition } from "@/features/positions/service";
import { recordVersionSchema } from "@/lib/api/concurrency";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

export async function savePositionAction(
    churchId: string,
    ministryId: string,
    input: CreatePositionInput,
    current?: { id: string; version: string },
) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: z.uuid().parse(churchId) });
        const values = createPositionSchema(await getTranslations("Validation")).parse(input);
        const ministry = z.uuid().parse(ministryId);
        const edit = z.object({ id: z.uuid(), version: recordVersionSchema }).optional().parse(current);
        if (edit) await updatePosition(context, ministry, edit.id, values, edit.version);
        else await createPosition(context, ministry, values);
        revalidatePath(`/${context.church.slug}/ministries/${ministry}`);
    });
}

export async function archivePositionAction(churchId: string, ministryId: string, id: string, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: z.uuid().parse(churchId) });
        const ministry = z.uuid().parse(ministryId);
        await archivePosition(context, ministry, z.uuid().parse(id), recordVersionSchema.parse(version));
        revalidatePath(`/${context.church.slug}/ministries/${ministry}`);
    });
}
