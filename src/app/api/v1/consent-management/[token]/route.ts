import { NextResponse } from "next/server";
import { privacyNoticeQuery } from "@/features/privacy/schemas";
import { getConsentManagement } from "@/features/privacy/service";
import { apiHandler, publicCaller, searchParams } from "@/lib/api/handler";
export const GET = apiHandler<{ token: string }, false>(
    { route: "/api/v1/consent-management/[token]", auth: false },
    async (request, { actor, params }) => {
        return NextResponse.json(
            await getConsentManagement(
                publicCaller(request, actor),
                params.token,
                privacyNoticeQuery.parse(searchParams(request)).language,
                request.headers.get("accept-language") ?? undefined,
            ),
            { headers: { "Cache-Control": "no-store" } },
        );
    },
);
