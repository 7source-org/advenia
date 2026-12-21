import { NextResponse } from "next/server";
import { revokeSession } from "@/features/sessions/service";
import { apiHandler } from "@/lib/api/handler";

export const DELETE = apiHandler<{ id: string }>(
    { route: "/api/v1/me/sessions/[id]", sessionOnly: true, idempotency: false },
    async (_request, { actor, params }) => {
        await revokeSession(actor, params.id);
        return new NextResponse(null, { status: 204 });
    },
);
