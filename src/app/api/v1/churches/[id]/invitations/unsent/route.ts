import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { countUnsentInvitations } from "@/features/persons/unsent-invitations";
import { apiHandler } from "@/lib/api/handler";

const route = "/api/v1/churches/[id]/invitations/unsent";

export const GET = apiHandler<{ id: string }>({ route, sessionOnly: true }, async (_request, { actor, params }) =>
    NextResponse.json(await countUnsentInvitations(await resolveChurchContext(actor, { id: params.id }))),
);
