"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type CreateMinistryFormValues, createMinistrySchema } from "@/features/ministries/schemas";
import { createMinistry } from "@/features/ministries/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

export async function createMinistryAction(churchId: string, input: CreateMinistryFormValues) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        await createMinistry(context, createMinistrySchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}/ministries`);
    });
}
