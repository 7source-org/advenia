import { NextResponse } from "next/server";
import { z } from "zod";
import { markNotificationRead } from "@/features/notifications/service";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler<{ id: string }>({ route: "/api/v1/me/notifications/[id]/read" }, async (_request, { actor, params }) =>
    NextResponse.json(await markNotificationRead(actor, z.string().min(1).parse(params.id))),
);
