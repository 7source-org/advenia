import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { churchAssistantChange } from "@/features/assistant/schemas";
import { getChurchAssistant, updateChurchAssistant } from "@/features/assistant/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };
const route = "/api/v1/churches/[id]/assistant";

export const GET = apiHandler<Params>({ route, sessionOnly: true, idempotency: false }, async (_request, { actor, params }) => {
    const settings = await getChurchAssistant(await resolveChurchContext(actor, { id: params.id }));
    return NextResponse.json(settings, { headers: { ETag: etagOf(settings.updatedAt), "Cache-Control": "no-store" } });
});

export const PATCH = apiHandler<Params>({ route, sessionOnly: true, idempotency: false }, async (request, { actor, params }) => {
    const input = churchAssistantChange.parse(await request.json());
    const settings = await updateChurchAssistant(await resolveChurchContext(actor, { id: params.id }), input, expectedVersion(request));
    return NextResponse.json(settings, { headers: { ETag: etagOf(settings.updatedAt), "Cache-Control": "no-store" } });
});
