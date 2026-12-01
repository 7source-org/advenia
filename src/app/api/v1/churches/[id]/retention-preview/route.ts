import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { retentionPreviewQuery } from "@/features/privacy/schemas";
import { previewRetention } from "@/features/privacy/service";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string }>({ route: "/api/v1/churches/[id]/retention-preview" }, async (request, { actor, params }) => {
    const { months } = retentionPreviewQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
    return NextResponse.json(await previewRetention(await resolveChurchContext(actor, { id: params.id }), months));
});
