import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { inviteToChurchSchema, listChurchLoginsQuery } from "@/features/churches/schemas";
import { inviteToChurch, listChurchLogins, resolveChurchContext } from "@/features/churches/service";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler, searchParams } from "@/lib/api/handler";

type Params = { id: string };

export const GET = apiHandler<Params>({ route: "/api/v1/churches/[id]/users" }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await listChurchLogins(context, listChurchLoginsQuery.parse(searchParams(request))));
});

export const POST = apiHandler<Params>({ route: "/api/v1/churches/[id]/users" }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const input = inviteToChurchSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(await request.json());
    const login = await inviteToChurch(context, input);
    return NextResponse.json(login, { status: 201, headers: { ETag: etagOf(login.updatedAt) } });
});
