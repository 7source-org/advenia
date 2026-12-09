import { NextResponse } from "next/server";
import { updateMetaSettingsSchema } from "@/features/whatsapp/schemas";
import { getMetaSettings, updateMetaSettings } from "@/features/whatsapp/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

const route = "/api/v1/instance/whatsapp-providers/meta";

export const GET = apiHandler({ route }, async (_request, { actor }) => {
    const settings = await getMetaSettings(actor);
    return NextResponse.json(settings, { headers: { ETag: etagOf(settings.updatedAt), "Cache-Control": "no-store" } });
});

export const PATCH = apiHandler({ route }, async (request, { actor }) => {
    const input = updateMetaSettingsSchema.parse(await request.json());
    const settings = await updateMetaSettings(actor, input, expectedVersion(request));
    return NextResponse.json(settings, { headers: { ETag: etagOf(settings.updatedAt), "Cache-Control": "no-store" } });
});
