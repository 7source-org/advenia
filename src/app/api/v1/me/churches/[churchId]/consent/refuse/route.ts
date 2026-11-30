import { NextResponse } from "next/server";
import { consentAnswerSchema } from "@/features/privacy/schemas";
import { refuseOwnConsent } from "@/features/privacy/service";
import { apiHandler } from "@/lib/api/handler";
export const POST = apiHandler<{ churchId: string }>(
    { route: "/api/v1/me/churches/[churchId]/consent/refuse" },
    async (request, { actor, params }) => {
        await refuseOwnConsent(actor, params.churchId, consentAnswerSchema.parse(await request.json()));
        return new NextResponse(null, { status: 204 });
    },
);
