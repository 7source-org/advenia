import { NextResponse } from "next/server";
import { listUsersQuery } from "@/features/users/schemas";
import { listUsers } from "@/features/users/service";
import { optionalJson } from "@/lib/api/body";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler({ route: "/api/v1/users/search", scope: "read", idempotency: false }, async (request, { actor }) =>
    NextResponse.json(await listUsers(actor, listUsersQuery.parse(await optionalJson(request)))),
);
