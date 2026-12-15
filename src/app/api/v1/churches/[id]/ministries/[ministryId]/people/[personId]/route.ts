import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { updateMinistryPersonPositionsSchema } from "@/features/ministries/schemas";
import { removeMinistryPerson, updateMinistryPersonPositions } from "@/features/ministries/service";
import { etagOf, expectedVersion } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; ministryId: string; personId: string };

const route = "/api/v1/churches/[id]/ministries/[ministryId]/people/[personId]";

export const PATCH = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const input = updateMinistryPersonPositionsSchema(t).parse(await request.json());
    const person = await updateMinistryPersonPositions(context, params.ministryId, params.personId, input, expectedVersion(request));
    return NextResponse.json(person, { headers: { ETag: etagOf(person.updatedAt!) } });
});

export const DELETE = apiHandler<Params>({ route }, async (_request, { actor, params }) => {
    await removeMinistryPerson(await resolveChurchContext(actor, { id: params.id }), params.ministryId, params.personId);
    return new NextResponse(null, { status: 204 });
});
