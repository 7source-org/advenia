import { NextResponse } from "next/server";
import { consentAnswerSchema } from "@/features/privacy/schemas";
import { giveConsent } from "@/features/privacy/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";
export const POST = apiHandler<{ token: string }, false>(
    { route: "/api/v1/consent/[token]/give", auth: false },
    async (request, { actor, params }) => {
        const input = consentAnswerSchema.parse(await request.json());
        const result = await giveConsent(publicCaller(request, actor), params.token, input);
        return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
    },
);
