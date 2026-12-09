import { NextResponse } from "next/server";
import { listMetaTemplates } from "@/features/whatsapp/service";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/instance/whatsapp-providers/meta/templates" }, async (_request, { actor }) =>
    NextResponse.json(await listMetaTemplates(actor), { headers: { "Cache-Control": "no-store" } }),
);
