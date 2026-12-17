import { NextResponse } from "next/server";

import { assistantAccessChange } from "@/features/assistant/schemas";
import { getAssistantAccess, updateAssistantAccess } from "@/features/assistant/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };
const route = "/api/v1/me/assistant/[id]";

export const GET = apiHandler<Params>({ route, sessionOnly: true, idempotency: false }, async (_request, { actor, params }) => {
    const settings = await getAssistantAccess(actor, params.id);
    return NextResponse.json(settings, { headers: { ETag: etagOf(settings.updatedAt), "Cache-Control": "no-store" } });
});

export const PATCH = apiHandler<Params>({ route, sessionOnly: true, idempotency: false }, async (request, { actor, params }) => {
    const input = assistantAccessChange.parse(await request.json());
    const settings = await updateAssistantAccess(actor, params.id, input, expectedVersion(request));
    return NextResponse.json(settings, { headers: { ETag: etagOf(settings.updatedAt), "Cache-Control": "no-store" } });
});
