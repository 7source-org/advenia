import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { listPersonsQuery, registerPersonSchema } from "@/features/persons/schemas";
import { listPersons, registerPerson } from "@/features/persons/service";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler, peopleListParams } from "@/lib/api/handler";

type Params = { id: string };

const route = "/api/v1/churches/[id]/persons";

export const GET = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(await listPersons(context, listPersonsQuery.parse(peopleListParams(request))));
});

export const POST = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const person = await registerPerson(context, registerPersonSchema(t).parse(await request.json()));
    return NextResponse.json(person, { status: 201, headers: { ETag: etagOf(person.updatedAt) } });
});
