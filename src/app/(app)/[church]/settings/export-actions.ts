"use server";

import { getTranslations } from "next-intl/server";
import { type RequestChurchExportInput, requestChurchExportSchema } from "@/features/church-transfer/schemas";
import { requestChurchExport } from "@/features/church-transfer/service";
import { resolveChurchContext } from "@/features/churches/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

export async function requestChurchExportAction(churchId: string, input: RequestChurchExportInput) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        return requestChurchExport(context, requestChurchExportSchema(await getTranslations("Validation")).parse(input));
    });
}
