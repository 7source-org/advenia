import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { updatePersonSchema } from "@/features/persons/schemas";
import { getPerson, updatePerson } from "@/features/persons/service";
import { removePersonSchema } from "@/features/privacy/schemas";
import { removePerson } from "@/features/privacy/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; personId: string };

const route = "/api/v1/churches/[id]/persons/[personId]";

export const GET = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    const person = await getPerson(await resolveChurchContext(actor, { id: params.id }), params.personId);
    return NextResponse.json(person, { headers: { ETag: etagOf(person.updatedAt) } });
});

export const PATCH = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = updatePersonSchema(t).parse(await request.json());
    const person = await updatePerson(context, params.personId, input, expectedVersion(request));
    return NextResponse.json(person, { headers: { ETag: etagOf(person.updatedAt) } });
});

export const DELETE = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    await removePerson(context, params.personId, removePersonSchema(t).parse(await request.json()));
    return new NextResponse(null, { status: 204 });
});
