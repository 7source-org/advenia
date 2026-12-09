import { NextResponse } from "next/server";
import { chooseWhatsAppDestinationsSchema } from "@/features/privacy/schemas";
import { chooseWhatsAppDestinations } from "@/features/privacy/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";
export const PUT = apiHandler<{ token: string }, false>(
    { route: "/api/v1/consent-management/[token]/whatsapp-destinations", auth: false },
    async (request, { actor, params }) => {
        const input = chooseWhatsAppDestinationsSchema.parse(await request.json());
        return NextResponse.json(await chooseWhatsAppDestinations(publicCaller(request, actor), params.token, input));
    },
);
