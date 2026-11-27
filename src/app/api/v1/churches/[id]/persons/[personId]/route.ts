import { NextResponse } from "next/server";
import { resolveChurchContext } from "@/features/churches/service";
import { getPerson } from "@/features/persons/service";
import { etagOf } from "@/lib/api/concurrency";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string; personId: string };

export const GET = apiHandler<Params>({ route: "/api/v1/churches/[id]/persons/[personId]" }, async (_request, { actor, params }) => {
    const person = await getPerson(await resolveChurchContext(actor, { id: params.id }), params.personId);
    return NextResponse.json(person, { headers: { ETag: etagOf(person.updatedAt) } });
});
