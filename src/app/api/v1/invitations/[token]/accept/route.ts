import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { acceptInvitationSchema } from "@/features/persons/schemas";
import { acceptInvitation } from "@/features/persons/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler, publicCaller } from "@/lib/api/handler";

type Params = { token: string };

/**
 * Accepts an Invitation with the link's token. Creating a login answers as Better Auth's sign-in: the session's token
 * in the body (a native app's session) and its cookie on the response (a browser's). An existing login accepts from
 * its own session, which stays (no token).
 */
export const POST = apiHandler<Params, false>(
    { route: "/api/v1/invitations/[token]/accept", auth: false },
    async (request, { actor, params }) => {
        const input = acceptInvitationSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(
            await optionalJson(request),
        );
        const accepted = await acceptInvitation(publicCaller(request, actor), params.token, input, request.headers);
        return NextResponse.json(accepted, { headers: { "Cache-Control": "no-store" } });
    },
);
