import { NextResponse } from "next/server";
import { listSessions, revokeOtherSessions } from "@/features/sessions/service";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/me/sessions", sessionOnly: true, idempotency: false }, async (_request, { actor }) =>
    NextResponse.json(await listSessions(actor)),
);

/** Signs out every session except the current one. */
export const DELETE = apiHandler({ route: "/api/v1/me/sessions", sessionOnly: true, idempotency: false }, async (_request, { actor }) =>
    NextResponse.json(await revokeOtherSessions(actor)),
);
