import { NextResponse } from "next/server";
import { updateUserSchema } from "@/features/users/schemas";
import { getUser, updateUser } from "@/features/users/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };

export const GET = apiHandler<Params>({ route: "/api/v1/users/[id]" }, async (_request, { actor, params }) => {
    const user = await getUser(actor, params.id);
    return NextResponse.json(user, { headers: { ETag: etagOf(user.updatedAt) } });
});

export const PATCH = apiHandler<Params>({ route: "/api/v1/users/[id]" }, async (request, { actor, params }) => {
    const input = updateUserSchema.parse(await request.json());
    const user = await updateUser(actor, params.id, input, expectedVersion(request));
    return NextResponse.json(user, { headers: { ETag: etagOf(user.updatedAt) } });
});
