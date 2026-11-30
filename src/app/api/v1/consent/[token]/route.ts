import { NextResponse } from "next/server";
import { privacyNoticeQuery } from "@/features/privacy/schemas";
import { getConsentPage } from "@/features/privacy/service";
import { apiHandler, publicCaller, searchParams } from "@/lib/api/handler";
export const GET = apiHandler<{ token: string }, false>(
    { route: "/api/v1/consent/[token]", auth: false },
    async (request, { actor, params }) => {
        const { language } = privacyNoticeQuery.parse(searchParams(request));
        return NextResponse.json(
            await getConsentPage(publicCaller(request, actor), params.token, language, request.headers.get("accept-language") ?? undefined),
            {
                headers: { "Cache-Control": "no-store" },
            },
        );
    },
);
