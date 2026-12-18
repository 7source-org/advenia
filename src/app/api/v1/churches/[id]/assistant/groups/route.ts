import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { groupCreate } from "@/features/assistant/schemas";
import { listGroups, registerGroup } from "@/features/assistant/service";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler, searchParams } from "@/lib/api/handler";
import { paginationQuery } from "@/lib/api/pagination";

type Params = { id: string };
const route = "/api/v1/churches/[id]/assistant/groups";

export const GET = apiHandler<Params>({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await listGroups(context, paginationQuery.parse(searchParams(request))));
});

export const POST = apiHandler<Params>({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const group = await registerGroup(context, groupCreate.parse(await request.json()));
    return NextResponse.json(group, { status: 201, headers: { ETag: etagOf(group.updatedAt) } });
});
