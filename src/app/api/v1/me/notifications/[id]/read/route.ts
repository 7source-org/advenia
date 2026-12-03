import { NextResponse } from "next/server";
import { markNotificationRead } from "@/features/notifications/service";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler<{ id: string }>({ route: "/api/v1/me/notifications/[id]/read" }, async (_request, { actor, params }) =>
    NextResponse.json(await markNotificationRead(actor, params.id)),
);
