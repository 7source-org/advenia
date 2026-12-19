import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { apiHandler } from "@/lib/api/handler";
import { previewKnowledge } from "@/features/assistant/service";
import { previewInput } from "@/features/assistant/schemas";
import { isLocale } from "@/i18n/config";
const route = "/api/v1/churches/[id]/assistant/knowledge/preview";
export const POST = apiHandler({ route, sessionOnly: true, idempotency: false }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id! });
    const locale = request.headers.get("Accept-Language") ?? "en";
    return NextResponse.json(await previewKnowledge(context, previewInput.parse(await request.json()), isLocale(locale) ? locale : "en"));
});
