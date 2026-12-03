import { NextResponse } from "next/server";
import { countUnreadNotifications } from "@/features/notifications/service";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/me/notifications/unread-count" }, async (_request, { actor }) =>
    NextResponse.json(await countUnreadNotifications(actor), { headers: { "Cache-Control": "no-store" } }),
);
