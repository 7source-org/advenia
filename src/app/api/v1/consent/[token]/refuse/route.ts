import { NextResponse } from "next/server";
import { consentAnswerSchema } from "@/features/privacy/schemas";
import { refuseConsent } from "@/features/privacy/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";
export const POST = apiHandler<{ token: string }, false>(
    { route: "/api/v1/consent/[token]/refuse", auth: false },
    async (request, { actor, params }) => {
        const input = consentAnswerSchema.parse(await request.json());
        await refuseConsent(publicCaller(request, actor), params.token, input);
        return new NextResponse(null, { status: 204 });
    },
);
