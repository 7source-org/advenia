import { NextResponse } from "next/server";
import { consentAnswerSchema } from "@/features/privacy/schemas";
import { giveOwnConsent } from "@/features/privacy/service";
import { apiHandler } from "@/lib/api/handler";
export const POST = apiHandler<{ churchId: string }>(
    { route: "/api/v1/me/churches/[churchId]/consent/give" },
    async (request, { actor, params }) => {
        await giveOwnConsent(actor, params.churchId, consentAnswerSchema.parse(await request.json()));
        return new NextResponse(null, { status: 204 });
    },
);
