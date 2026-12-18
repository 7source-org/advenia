import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { groupChange } from "@/features/assistant/schemas";
import { getGroup, updateGroup } from "@/features/assistant/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; groupId: string };
const route = "/api/v1/churches/[id]/assistant/groups/[groupId]";

export const GET = apiHandler<Params>({ route, sessionOnly: true }, async (_request, { actor, params }) => {
    const group = await getGroup(await resolveChurchContext(actor, { id: params.id }), params.groupId);
    return NextResponse.json(group, { headers: { ETag: etagOf(group.updatedAt) } });
});

export const PATCH = apiHandler<Params>({ route, sessionOnly: true }, async (request, { actor, params }) => {
    const input = groupChange.parse(await request.json());
    const context = await resolveChurchContext(actor, { id: params.id });
    const group = await updateGroup(context, params.groupId, input, expectedVersion(request));
    return NextResponse.json(group, { headers: { ETag: etagOf(group.updatedAt) } });
});
