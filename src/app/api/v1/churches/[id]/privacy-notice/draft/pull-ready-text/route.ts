import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { pullNoticeReadyText } from "@/features/privacy/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler<{ id: string }>(
    { route: "/api/v1/churches/[id]/privacy-notice/draft/pull-ready-text" },
    async (request, { actor, params }) => {
        const draft = await pullNoticeReadyText(await resolveChurchContext(actor, { id: params.id }), expectedVersion(request));
        return NextResponse.json(draft, { headers: { ETag: etagOf(draft.updatedAt) } });
    },
);
