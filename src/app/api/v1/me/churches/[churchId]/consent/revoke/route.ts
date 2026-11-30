import { NextResponse } from "next/server";
import { revokeOwnConsent } from "@/features/privacy/service";
import { apiHandler } from "@/lib/api/handler";
export const POST = apiHandler<{ churchId: string }>(
    { route: "/api/v1/me/churches/[churchId]/consent/revoke" },
    async (_request, { actor, params }) => {
        await revokeOwnConsent(actor, params.churchId);
        return new NextResponse(null, { status: 204 });
    },
);
