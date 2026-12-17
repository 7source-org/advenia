import { NextResponse } from "next/server";
import { transcriptionQuery } from "@/features/assistant/schemas";
import { transcribeVoice } from "@/features/assistant/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

type Params = { id: string };
const route = "/api/v1/me/assistant/[id]/transcriptions";

// The voice note is the raw body, streamed to the service (kept out of the proxy, which buffers bodies) and never
// stored, so no Idempotency-Key replay keeps it either.
export const POST = apiHandler<Params>({ route, sessionOnly: true, idempotency: false }, async (request, { actor, params }) => {
    const { seconds } = transcriptionQuery.parse(searchParams(request));
    const declared = request.headers.get("content-length");
    const length = declared && /^\d+$/.test(declared) ? Number(declared) : null;
    const transcript = await transcribeVoice(actor, params.id, { seconds, length, body: request.body });
    return NextResponse.json(transcript, { headers: { "Cache-Control": "no-store" } });
});
