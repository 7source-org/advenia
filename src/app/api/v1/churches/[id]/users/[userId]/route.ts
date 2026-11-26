import { NextResponse } from "next/server";
import { updateChurchLoginSchema } from "@/features/churches/schemas";
import { getChurchLogin, resolveChurchContext, updateChurchLogin } from "@/features/churches/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; userId: string };

export const GET = apiHandler<Params>({ route: "/api/v1/churches/[id]/users/[userId]" }, async (_request, { actor, params }) => {
    const login = await getChurchLogin(await resolveChurchContext(actor, { id: params.id }), params.userId);
    return NextResponse.json(login, { headers: { ETag: etagOf(login.updatedAt) } });
});

export const PATCH = apiHandler<Params>({ route: "/api/v1/churches/[id]/users/[userId]" }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const input = updateChurchLoginSchema.parse(await request.json());
    const login = await updateChurchLogin(context, params.userId, input, expectedVersion(request));
    return NextResponse.json(login, { headers: { ETag: etagOf(login.updatedAt) } });
});
