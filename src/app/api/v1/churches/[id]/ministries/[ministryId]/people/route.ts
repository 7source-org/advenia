import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { addMinistryPersonSchema, listMinistryPeopleQuery } from "@/features/ministries/schemas";
import { addMinistryPerson, listMinistryPeople } from "@/features/ministries/service";
import { apiHandler, peopleListParams } from "@/lib/api/handler";

type Params = { id: string; ministryId: string };

const route = "/api/v1/churches/[id]/ministries/[ministryId]/people";

export const GET = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    return NextResponse.json(
        await listMinistryPeople(context, params.ministryId, listMinistryPeopleQuery.parse(peopleListParams(request))),
    );
});

export const POST = apiHandler<Params>({ route }, async (request, { actor, params }) => {
    const context = await resolveChurchContext(actor, { id: params.id });
    const t = await getTranslations({ locale: "en", namespace: "Validation" });
    const { person, added } = await addMinistryPerson(context, params.ministryId, addMinistryPersonSchema(t).parse(await request.json()));
    // Already serving: nothing was created
    return NextResponse.json(person, { status: added ? 201 : 200 });
});
