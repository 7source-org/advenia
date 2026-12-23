import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { inviteUserSchema, listUsersQuery } from "@/features/users/schemas";
import { inviteUser, listUsers } from "@/features/users/service";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler, peopleListParams } from "@/lib/api/handler";

export const GET = apiHandler({ route: "/api/v1/users" }, async (request, { actor }) => {
    const query = listUsersQuery.parse(peopleListParams(request));
    return NextResponse.json(await listUsers(actor, query));
});

export const POST = apiHandler({ route: "/api/v1/users" }, async (request, { actor }) => {
    const input = inviteUserSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(await request.json());
    const user = await inviteUser(actor, input);
    return NextResponse.json(user, { status: 201, headers: { ETag: etagOf(user.updatedAt) } });
});
