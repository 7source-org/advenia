"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { type CreateChurchInput, createChurchSchema } from "@/features/churches/schemas";
import { createChurch } from "@/features/churches/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

export async function createChurchAction(input: CreateChurchInput) {
    return runAction(async () => {
        const actor = await requireActor();
        const church = await createChurch(actor, createChurchSchema(await getTranslations("Validation")).parse(input));
        revalidatePath("/churches");
        return church;
    });
}
