import { NextResponse } from "next/server";
import { markAllNotificationsRead } from "@/features/notifications/service";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler({ route: "/api/v1/me/notifications/read-all" }, async (_request, { actor }) =>
    NextResponse.json(await markAllNotificationsRead(actor)),
);
