import { NextResponse } from "next/server";
import { revokeConsent } from "@/features/privacy/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";
export const POST = apiHandler<{ token: string }, false>(
    { route: "/api/v1/consent-management/[token]/revoke", auth: false },
    async (request, { actor, params }) => {
        await revokeConsent(publicCaller(request, actor), params.token);
        return new NextResponse(null, { status: 204 });
    },
);
