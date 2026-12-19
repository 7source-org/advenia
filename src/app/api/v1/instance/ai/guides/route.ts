import { NextResponse } from "next/server";
import { guidesStatus } from "@/features/assistant/service";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/instance/ai/guides", sessionOnly: true }, async (_request, { actor }) =>
    NextResponse.json(await guidesStatus(actor), { headers: { "Cache-Control": "no-store" } }),
);
