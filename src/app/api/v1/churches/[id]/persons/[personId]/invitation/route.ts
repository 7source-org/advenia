import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { sendInvitationSchema } from "@/features/persons/schemas";
import { cancelInvitation, sendInvitation } from "@/features/persons/service";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; personId: string };

const route = "/api/v1/churches/[id]/persons/[personId]/invitation";

/** Sends the Person's Invitation, or sends it again (a new link, the old one dead). The body is optional. */
export const POST = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const body = (await request.text()).trim();
    const input = sendInvitationSchema.parse(body ? JSON.parse(body) : {});
    const invitation = await sendInvitation(context, params.personId, input);
    return NextResponse.json(invitation, { status: 201 });
});

export const DELETE = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    await cancelInvitation(await resolveChurchContext(actor, { id: params.id }), params.personId);
    return new NextResponse(null, { status: 204 });
});
