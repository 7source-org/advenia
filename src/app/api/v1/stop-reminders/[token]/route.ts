import { NextResponse } from "next/server";
import { confirmStopReminders, getStopReminders } from "@/features/stop-reminders/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";

export const GET = apiHandler<{ token: string }, false>(
    { route: "/api/v1/stop-reminders/[token]", auth: false },
    async (request, { actor, params }) =>
        NextResponse.json(await getStopReminders(publicCaller(request, actor), params.token), { headers: { "Cache-Control": "no-store" } }),
);

// Also a mail client's one-click unsubscribe (RFC 8058, `List-Unsubscribe-Post`): its form body is not read
export const POST = apiHandler<{ token: string }, false>(
    { route: "/api/v1/stop-reminders/[token]", auth: false },
    async (request, { actor, params }) =>
        NextResponse.json(await confirmStopReminders(publicCaller(request, actor), params.token), {
            headers: { "Cache-Control": "no-store" },
        }),
);
