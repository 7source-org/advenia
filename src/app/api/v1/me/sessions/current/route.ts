import { NextResponse } from "next/server";
import { signOutCurrentSession } from "@/features/sessions/service";
import { apiHandler } from "@/lib/api/handler";
import { auth } from "@/lib/auth";

export const DELETE = apiHandler(
    { route: "/api/v1/me/sessions/current", sessionOnly: true, idempotency: false },
    async (_request, { actor }) => {
        await signOutCurrentSession(actor);
        // The service revoked the authenticated row. Let Better Auth expire its cookies via nextCookies
        // without resolving or deleting a second session from request headers.
        await auth.api.signOut({ headers: new Headers() });
        return new NextResponse(null, { status: 204 });
    },
);
