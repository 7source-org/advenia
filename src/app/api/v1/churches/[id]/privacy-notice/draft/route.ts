import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { saveNoticeDraftSchema } from "@/features/privacy/schemas";
import { getNoticeDraft, saveNoticeDraft } from "@/features/privacy/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };

const route = "/api/v1/churches/[id]/privacy-notice/draft";

export const GET = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    const draft = await getNoticeDraft(await resolveChurchContext(actor, { id: params.id }));
    return NextResponse.json(draft, { headers: { ETag: etagOf(draft.updatedAt) } });
});

export const PUT = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = saveNoticeDraftSchema(t).parse(await request.json());
    const draft = await saveNoticeDraft(context, input, expectedVersion(request));
    return NextResponse.json(draft, { headers: { ETag: etagOf(draft.updatedAt) } });
});
