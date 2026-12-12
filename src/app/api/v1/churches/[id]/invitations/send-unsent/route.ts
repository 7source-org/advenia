import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { sendUnsentInvitations } from "@/features/persons/unsent-invitations";
import { apiHandler } from "@/lib/api/handler";

const route = "/api/v1/churches/[id]/invitations/send-unsent";

export const POST = apiHandler<{ id: string }>({ route, sessionOnly: true }, async (_request, { actor, params }) =>
    NextResponse.json(await sendUnsentInvitations(await resolveChurchContext(actor, { id: params.id })), { status: 202 }),
);
