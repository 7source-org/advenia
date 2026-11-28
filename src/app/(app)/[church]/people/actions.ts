"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { resolveChurchContext } from "@/features/churches/service";
import { type RegisterPersonInput, type UpdatePersonInput, registerPersonSchema, updatePersonSchema } from "@/features/persons/schemas";
import { registerPerson, updatePerson } from "@/features/persons/service";
import { runAction } from "@/lib/action";
import { requireActor } from "@/lib/auth";

/** Registers a Person; a refusal keeps its code and details (`EMAIL_TAKEN`, `POSSIBLE_DUPLICATE`) for the form. */
export async function registerPersonAction(churchId: string, input: RegisterPersonInput) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const person = await registerPerson(context, registerPersonSchema(await getTranslations("Validation")).parse(input));
        revalidatePath(`/${context.church.slug}/people`);
        return { id: person.id, name: person.name };
    });
}

/**
 * Edits a Person. `version` = the Person's `updatedAt` when the dialog opened: fails with STALE_RESOURCE if someone
 * changed the Person or its Link since; other refusals keep their code and details for the form.
 */
export async function updatePersonAction(churchId: string, personId: string, input: UpdatePersonInput, version: string) {
    return runAction(async () => {
        const context = await resolveChurchContext(await requireActor(), { id: churchId });
        const schema = updatePersonSchema(await getTranslations("Validation"));
        const person = await updatePerson(context, personId, schema.parse(input), new Date(version));
        revalidatePath(`/${context.church.slug}/people`);
        return { id: person.id, name: person.name };
    });
}
