import { NextResponse } from "next/server";
import { myNotificationsQuery } from "@/features/notifications/schemas";
import { listMyNotifications } from "@/features/notifications/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/me/notifications" }, async (request, { actor }) =>
    NextResponse.json(await listMyNotifications(actor, myNotificationsQuery.parse(searchParams(request))), {
        headers: { "Cache-Control": "no-store" },
    }),
);
