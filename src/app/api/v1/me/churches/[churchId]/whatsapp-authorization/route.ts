import { NextResponse } from "next/server";
import { authorizeWhatsAppSchema } from "@/features/privacy/schemas";
import { authorizeOwnWhatsApp, getOwnWhatsAppAuthorization } from "@/features/privacy/service";
import { apiHandler } from "@/lib/api/handler";

const route = "/api/v1/me/churches/[churchId]/whatsapp-authorization";
const noStore = { headers: { "Cache-Control": "no-store" } };

export const GET = apiHandler<{ churchId: string }>({ route }, async (_request, { actor, params }) =>
    NextResponse.json(await getOwnWhatsAppAuthorization(actor, params.churchId), noStore),
);

export const PUT = apiHandler<{ churchId: string }>({ route }, async (request, { actor, params }) => {
    const input = authorizeWhatsAppSchema.parse(await request.json());
    return NextResponse.json(await authorizeOwnWhatsApp(actor, params.churchId, input), noStore);
});
