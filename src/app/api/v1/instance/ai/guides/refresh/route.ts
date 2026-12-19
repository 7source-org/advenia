import { NextResponse } from "next/server";
import { refreshGuides } from "@/features/assistant/service";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler({ route: "/api/v1/instance/ai/guides/refresh", sessionOnly: true }, async (_request, { actor }) =>
    NextResponse.json(await refreshGuides(actor), { status: 202 }),
);
