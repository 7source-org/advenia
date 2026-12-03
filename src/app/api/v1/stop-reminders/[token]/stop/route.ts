import { NextResponse } from "next/server";
import { confirmStopReminders } from "@/features/stop-reminders/service";
import { stopRemindersUrlOf } from "@/features/notifications/stop-token";
import { apiHandler, publicCaller } from "@/lib/api/handler";

const noStore = { "Cache-Control": "no-store" };

// Also a mail client's one-click unsubscribe (RFC 8058, `List-Unsubscribe-Post`): its form body is not read
export const POST = apiHandler<{ token: string }, false>(
    { route: "/api/v1/stop-reminders/[token]/stop", auth: false },
    async (request, { actor, params }) =>
        NextResponse.json(await confirmStopReminders(publicCaller(request, actor), params.token), { headers: noStore }),
);

// A mail client without one-click opens the `List-Unsubscribe` address in a browser: the page asks before stopping
export const GET = apiHandler<{ token: string }, false>(
    { route: "/api/v1/stop-reminders/[token]/stop", auth: false },
    async (_request, { params }) => NextResponse.redirect(stopRemindersUrlOf(params.token), { status: 303, headers: noStore }),
);
