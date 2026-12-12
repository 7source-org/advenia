"use server";

import { getTranslations } from "next-intl/server";
import { type RequestChurchExportInput, listChurchExportsQuery, requestChurchExportSchema } from "@/features/church-transfer/schemas";
import { getChurchExport, listChurchExports, requestChurchExport } from "@/features/church-transfer/service";
import { resolveChurchContext } from "@/features/churches/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

export async function requestChurchExportAction(churchId: string, input: RequestChurchExportInput) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        return requestChurchExport(context, requestChurchExportSchema(await getTranslations("Validation")).parse(input));
    });
}

/** The state of the export the wizard follows. */
export async function readChurchExportAction(churchId: string, exportId: string) {
    return runAction(async () => getChurchExport(await resolveChurchContext(await requireActor(), { id: churchId }), exportId));
}

/** A page of the Church's exports, read again as they change. */
export async function listChurchExportsAction(churchId: string, page: number) {
    return runAction(async () =>
        listChurchExports(await resolveChurchContext(await requireActor(), { id: churchId }), listChurchExportsQuery.parse({ page })),
    );
}
