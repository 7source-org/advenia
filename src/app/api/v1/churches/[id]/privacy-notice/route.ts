import { NextResponse } from "next/server";
import { privacyNoticeQuery } from "@/features/privacy/schemas";
import { getPrivacyNotice } from "@/features/privacy/service";
import { apiHandler, publicCaller, searchParams } from "@/lib/api/handler";

type Params = { id: string };

/** Public: anyone reads a Church's current Privacy notice and its Data protection contact, signed in or not. */
export const GET = apiHandler<Params, false>(
    { route: "/api/v1/churches/[id]/privacy-notice", auth: false },
    async (request, { actor, params }) => {
        publicCaller(request, actor);
        const { language } = privacyNoticeQuery.parse(searchParams(request));
        return NextResponse.json(await getPrivacyNotice(params.id, language));
    },
);
