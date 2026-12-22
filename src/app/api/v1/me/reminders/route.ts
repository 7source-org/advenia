import { NextResponse } from "next/server";
import { upcomingReminders } from "@/features/notifications/service";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/me/reminders", sessionOnly: true }, async (_request, { actor }) =>
    NextResponse.json(await upcomingReminders(actor), { headers: { "Cache-Control": "no-store" } }),
);
