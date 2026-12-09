import { NextResponse } from "next/server";
import { authorizeWhatsAppSchema } from "@/features/privacy/schemas";
import { authorizeRequestedWhatsApp, getRequestedWhatsAppAuthorization } from "@/features/privacy/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";

const route = "/api/v1/consent/[token]/whatsapp-authorization";
const noStore = { headers: { "Cache-Control": "no-store" } };

export const GET = apiHandler<{ token: string }, false>({ route, auth: false }, async (request, { actor, params }) =>
    NextResponse.json(await getRequestedWhatsAppAuthorization(publicCaller(request, actor), params.token), noStore),
);

export const PUT = apiHandler<{ token: string }, false>({ route, auth: false }, async (request, { actor, params }) => {
    const input = authorizeWhatsAppSchema.parse(await request.json());
    return NextResponse.json(await authorizeRequestedWhatsApp(publicCaller(request, actor), params.token, input), noStore);
});
