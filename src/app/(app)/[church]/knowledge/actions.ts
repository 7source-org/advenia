"use server";

import { resolveChurchContext } from "@/features/churches/service";
import { listPersonsQuery } from "@/features/persons/schemas";
import { listPersons } from "@/features/persons/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

/** The people a source may be shown to or a category delegated to (id and name only), first page of the search. */
export async function searchKnowledgePeopleAction(churchId: string, search: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const query = listPersonsQuery.parse({ search: search.trim() || undefined, pageSize: 20 });
        return (await listPersons(context, query)).data.map(({ id, name }) => ({ id, name }));
    });
}
