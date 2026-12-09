import { NextResponse } from "next/server";
import { authorizeWhatsAppSchema } from "@/features/privacy/schemas";
import { authorizeManagedWhatsApp, getManagedWhatsAppAuthorization } from "@/features/privacy/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";

const route = "/api/v1/consent-management/[token]/whatsapp-authorization";
const noStore = { headers: { "Cache-Control": "no-store" } };

export const GET = apiHandler<{ token: string }, false>({ route, auth: false }, async (request, { actor, params }) =>
    NextResponse.json(await getManagedWhatsAppAuthorization(publicCaller(request, actor), params.token), noStore),
);

export const PUT = apiHandler<{ token: string }, false>({ route, auth: false }, async (request, { actor, params }) => {
    const input = authorizeWhatsAppSchema.parse(await request.json());
    return NextResponse.json(await authorizeManagedWhatsApp(publicCaller(request, actor), params.token, input), noStore);
});
