import { privacyNoticeQuery } from "@/features/privacy/schemas";
import { NextResponse } from "next/server";
import { getInvitationByToken } from "@/features/persons/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

type Params = { token: string };

/** Public: the link's token is the proof. What the invitation page shows before accepting or declining. */
export const GET = apiHandler<Params, false>({ route: "/api/v1/invitations/[token]", auth: false }, async (request, { params }) =>
    NextResponse.json(await getInvitationByToken(params.token, privacyNoticeQuery.parse(searchParams(request)).language), {
        headers: { "Cache-Control": "no-store" },
    }),
);
