import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { requestChurchExportSchema } from "@/features/church-transfer/schemas";
import { requestChurchExport } from "@/features/church-transfer/service";
import { resolveChurchContext } from "@/features/churches/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler } from "@/lib/api/handler";

// No Idempotency-Key: it stores a fast hash of the body, which holds the password. A repeated request is refused by
// the one export in progress instead.
export const POST = apiHandler<{ id: string }>(
    { route: "/api/v1/churches/[id]/exports", sessionOnly: true, idempotency: false },
    async (request, { actor, params }) => {
        const context = await resolveChurchContext(actor, { id: params.id });
        const t = await getTranslations({ locale: "en", namespace: "Validation" });
        const input = requestChurchExportSchema(t).parse(await optionalJson(request));
        return NextResponse.json(await requestChurchExport(context, input), { status: 201 });
    },
);
