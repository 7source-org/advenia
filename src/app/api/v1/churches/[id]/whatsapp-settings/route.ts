import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { updateChurchWhatsAppSettingsSchema } from "@/features/whatsapp/schemas";
import { getChurchWhatsAppSettings, updateChurchWhatsAppSettings } from "@/features/whatsapp/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };
const route = "/api/v1/churches/[id]/whatsapp-settings";

export const GET = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    const settings = await getChurchWhatsAppSettings(await resolveChurchContext(actor, { id: params.id }));
    return NextResponse.json(settings, { headers: { ETag: etagOf(settings.updatedAt), "Cache-Control": "no-store" } });
});

export const PATCH = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const input = updateChurchWhatsAppSettingsSchema.parse(await request.json());
    const settings = await updateChurchWhatsAppSettings(
        await resolveChurchContext(actor, { id: params.id }),
        input,
        expectedVersion(request),
    );
    return NextResponse.json(settings, { headers: { ETag: etagOf(settings.updatedAt), "Cache-Control": "no-store" } });
});
