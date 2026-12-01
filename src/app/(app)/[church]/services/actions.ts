"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type CreateServiceInput, createServiceSchema } from "@/features/services/schemas";
import { createService } from "@/features/services/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

export async function createServiceAction(churchId: string, input: CreateServiceInput) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const service = await createService(context, createServiceSchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}/services`);
        return service.localDate;
    });
}
