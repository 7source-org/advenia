import { NextResponse } from "next/server";
import { declineInvitation } from "@/features/persons/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";

type Params = { token: string };

/** Declines an Invitation with the link's token alone. */
export const POST = apiHandler<Params, false>(
    { route: "/api/v1/invitations/[token]/decline", auth: false },
    async (request, { actor, params }) => {
        await declineInvitation(publicCaller(request, actor), params.token);
        return new NextResponse(null, { status: 204 });
    },
);
