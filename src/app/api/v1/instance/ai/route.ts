import { NextResponse } from "next/server";
import { changeSchema } from "@/features/assistant/schemas";
import { getAI, changeAI } from "@/features/assistant/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

const route = "/api/v1/instance/ai";

export const GET = apiHandler({ route, sessionOnly: true }, async (_request, { actor }) => {
    const settings = await getAI(actor);
    return NextResponse.json(settings, { headers: { ETag: etagOf(settings.updatedAt), "Cache-Control": "no-store" } });
});

export const PATCH = apiHandler({ route, sessionOnly: true, replayPermission: "instance:manage-ai" }, async (request, { actor }) => {
    const input = changeSchema.parse(await request.json());
    const settings = await changeAI(actor, input, expectedVersion(request));
    return NextResponse.json(settings, { headers: { ETag: etagOf(settings.updatedAt), "Cache-Control": "no-store" } });
});
