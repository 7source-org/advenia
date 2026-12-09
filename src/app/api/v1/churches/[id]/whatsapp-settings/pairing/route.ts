import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { startEvolutionPairing } from "@/features/whatsapp/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler<{ id: string }>(
    { route: "/api/v1/churches/[id]/whatsapp-settings/pairing", idempotency: false },
    async (request, { actor, params }) => {
        const settings = await startEvolutionPairing(await resolveChurchContext(actor, { id: params.id }), expectedVersion(request));
        return NextResponse.json(settings, { headers: { ETag: etagOf(settings.updatedAt), "Cache-Control": "no-store" } });
    },
);
