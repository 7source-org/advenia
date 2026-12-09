import { NextResponse } from "next/server";
import { updateEvolutionSettingsSchema } from "@/features/whatsapp/schemas";
import { getEvolutionSettings, updateEvolutionSettings } from "@/features/whatsapp/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

const route = "/api/v1/instance/whatsapp-providers/evolution";

export const GET = apiHandler({ route }, async (_request, { actor }) => {
    const settings = await getEvolutionSettings(actor);
    return NextResponse.json(settings, { headers: { ETag: etagOf(settings.updatedAt), "Cache-Control": "no-store" } });
});

export const PATCH = apiHandler({ route }, async (request, { actor }) => {
    const input = updateEvolutionSettingsSchema.parse(await request.json());
    const settings = await updateEvolutionSettings(actor, input, expectedVersion(request));
    return NextResponse.json(settings, { headers: { ETag: etagOf(settings.updatedAt), "Cache-Control": "no-store" } });
});
