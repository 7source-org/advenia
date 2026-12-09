import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { recordWhatsAppAuthorizationSchema } from "@/features/privacy/schemas";
import { getPersonWhatsAppAuthorization, recordWhatsAppAuthorization } from "@/features/privacy/service";
import { apiHandler } from "@/lib/api/handler";

const route = "/api/v1/churches/[id]/persons/[personId]/whatsapp-authorization";
const noStore = { headers: { "Cache-Control": "no-store" } };

export const GET = apiHandler<{ id: string; personId: string }>({ route }, async (_request, { actor, params }) =>
    NextResponse.json(await getPersonWhatsAppAuthorization(await resolveChurchContext(actor, { id: params.id }), params.personId), noStore),
);

export const PUT = apiHandler<{ id: string; personId: string }>({ route }, async (request, { actor, params }) => {
    const input = recordWhatsAppAuthorizationSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(
        await request.json(),
    );
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await recordWhatsAppAuthorization(context, params.personId, input), noStore);
});
