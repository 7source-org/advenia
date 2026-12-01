"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type CreatePositionInput, createPositionSchema } from "@/features/positions/schemas";
import { archivePosition, createPosition, updatePosition } from "@/features/positions/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

export async function savePositionAction(
    churchId: string,
    ministryId: string,
    input: CreatePositionInput,
    current?: { id: string; version: string },
) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const values = createPositionSchema(await getTranslations("Validation")).parse(input);
        if (current) await updatePosition(context, ministryId, current.id, values, new Date(current.version));
        else await createPosition(context, ministryId, values);
        revalidatePath(`/${context.church.slug}/ministries/${ministryId}`);
    });
}

export async function archivePositionAction(churchId: string, ministryId: string, id: string, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await archivePosition(context, ministryId, id, new Date(version));
        revalidatePath(`/${context.church.slug}/ministries/${ministryId}`);
    });
}
