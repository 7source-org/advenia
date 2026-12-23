import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { consentBulkRequestSchema } from "@/features/privacy/schemas";
import { resendPendingConsent } from "@/features/privacy/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler } from "@/lib/api/handler";

const route = "/api/v1/churches/[id]/consent-requests/resend";

export const POST = apiHandler<{ id: string }>({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const { expectedRecipients } = consentBulkRequestSchema.parse(await optionalJson(request));
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await resendPendingConsent(context, expectedRecipients), { status: 202 });
});
