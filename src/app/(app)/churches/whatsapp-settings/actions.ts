"use server";

import { revalidatePath } from "next/cache";
import { metaTemplateVariantParamsSchema } from "@/features/whatsapp/schemas";
import { submitMetaTemplate } from "@/features/whatsapp/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

export async function submitTemplateVariantAction(name: string, locale: string) {
    return runAction(async () => {
        const variant = await submitMetaTemplate(await requireActor(), metaTemplateVariantParamsSchema.parse({ name, locale }));
        revalidatePath("/churches/whatsapp-settings");
        return variant;
    });
}
