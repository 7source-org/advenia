import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { listNoticeVersionsQuery } from "@/features/privacy/schemas";
import { listNoticeVersions } from "@/features/privacy/service";
import { apiHandler, searchParams } from "@/lib/api/handler";

type Params = { id: string };

export const GET = apiHandler<Params>({ route: "/api/v1/churches/[id]/privacy-notice/versions" }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await listNoticeVersions(context, listNoticeVersionsQuery.parse(searchParams(request))));
});
